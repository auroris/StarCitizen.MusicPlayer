import fs from "node:fs/promises";
import { DATA_CSP, NOSNIFF, rangeResponse } from "./http-policy.ts";
import os from "node:os";
import { identify } from "./install.ts";
import type { Install } from "./install.ts";
import type { ArchiveEntry, Catalog } from "../types/catalog.d.ts";
import type { audioWorker } from "../extractor/audio.ts";
type AudioWorker = Awaited<ReturnType<typeof audioWorker>>;
type Source = Install & { changed?: boolean };
type Piece = { from: number; frames: number };
type Decoded = { wav: Buffer<ArrayBuffer>; piece?: { start: number; frames: number; total: number } };
type Slot = { active: number; promise: Promise<AudioWorker> };
function createAudioService({
  maxWorkers = Math.min(4, Math.max(1, os.availableParallelism?.() ?? os.cpus().length)),
  startWorker,
  identifyInstall = identify,
}: { maxWorkers?: number; startWorker?(onExit: () => void): AudioWorker | Promise<AudioWorker>; identifyInstall?: typeof identify } = {}) {
  let install: Source | null = null, entries: Map<string, ArchiveEntry> | null = null, closed = false;
  const waiting: { resolve(): void; reject(error: Error): void }[] = [];
  const changed = "Install changed. Reopen the player to rebuild the index.";
  // The whole recording served last stays for the byte ranges an audio
  // element asks of it one after another. Nothing else is kept: pieces are
  // decoded as they are asked for and belong to whoever asked.
  let last: { key: string; bytes: Buffer<ArrayBuffer> } | null = null;
  const pending = new Map<string, Promise<Buffer<ArrayBuffer>>>(),
    checks = new WeakMap<Source, Promise<void>>(),
    pool: Slot[] = [];
  function spawnWorker() {
    const remove = () => {
      const i = pool.indexOf(slot);
      if (i >= 0) pool.splice(i, 1);
    };
    const promise = (
      startWorker
        ? Promise.resolve(startWorker(remove))
        : import("../extractor/audio.ts").then(({ audioWorker }) =>
            audioWorker(remove, { lazyDecoder: true }),
          )
    ).catch((error) => {
      remove();
      throw error;
    });
    const slot = { active: 0, promise };
    pool.push(slot);
    return slot;
  }
  // The whole recording as WAV (or its own bytes for .ogg); with `piece`
  // ({ from, frames }), { wav, piece } for those frames when it can be cut.
  async function decode(name: string, entry: ArchiveEntry, source: Source, piece?: Piece): Promise<Decoded> {
    let slot;
    for (;;) {
      if (closed) throw Error("Audio service closed");
      if (source !== install || source.changed) throw Error(changed);
      slot = pool.find(candidate => !candidate.active);
      if (!slot && pool.length < maxWorkers) slot = spawnWorker();
      if (slot) break;
      await new Promise<void>((resolve, reject) => waiting.push({ resolve, reject }));
    }
    slot.active = 1;
    try {
      const worker = await slot.promise;
      if (closed) throw Error("Audio service closed");
      const reply = await worker.request({ archive: source.archive, entry, passthrough: name.endsWith(".ogg"), piece }) as Uint8Array<ArrayBuffer> | { wav: Uint8Array<ArrayBuffer>; piece: Decoded["piece"] };
      const bytes = "wav" in reply ? reply.wav : reply;
      const wav = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return { wav, piece: "piece" in reply ? reply.piece : undefined };
    } finally {
      slot.active = 0;
      waiting.shift()?.resolve();
    }
  }
  async function audio(req: Request, name: string, piece?: Piece) {
    if (closed) throw Error("Audio service closed");
    const entry = entries?.get(name);
    if (!entry || !install) return new Response(null, { status: 404 });
    const source = install;
    if (source.changed) throw Error(changed);
    const stat = await fs.stat(source.archive);
    if (stat.size !== source.size || stat.mtimeMs !== source.mtime) {
      // Concurrent requests share one directory hash per install.
      let check = checks.get(source);
      if (!check) {
        check = identifyInstall(source.folder)
          .then((latest) => {
            if (latest.key !== source.key) {
              source.changed = true;
              if (source === install) for (const job of waiting.splice(0)) job.reject(Error(changed));
              throw Error(changed);
            }
            source.mtime = latest.mtime;
          })
          .finally(() => checks.delete(source));
        checks.set(source, check);
      }
      await check;
    }
    const key = source.key + name;
    const type = name.endsWith(".ogg") ? "audio/ogg" : "audio/wav";
    if (piece && last?.key !== key) {
      const cut = await decode(name, entry, source, piece);
      if (cut.piece)
        return new Response(req.method === "HEAD" ? null : cut.wav, {
          headers: {
            "Content-Type": "audio/wav",
            "Cache-Control": "no-store",
            "Content-Length": String(cut.wav.byteLength),
            "Content-Security-Policy": DATA_CSP,
            "X-Audio-Piece": [cut.piece.start, cut.piece.frames, cut.piece.total].join(" "),
            ...NOSNIFF,
          },
        });
      // It cannot be cut: the answer is the whole recording.
      if (source === install) last = { key, bytes: cut.wav };
    }
    let bytes = last?.key === key ? last.bytes : null;
    if (!bytes) {
      if (!pending.has(key))
        pending.set(
          key,
          decode(name, entry, source).then(result => result.wav).finally(() => pending.delete(key)),
        );
      bytes = await pending.get(key)!;
      if (source === install) last = { key, bytes };
    }
    const range = rangeResponse(req.method, req.headers.get("range"), bytes.length);
    if (range.status === 416)
      return new Response(null, { status: 416, headers: { ...range.headers, ...NOSNIFF } });
    const headers = {
      "Content-Type": type,
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
      ...NOSNIFF,
      ...range.headers,
    };
    return new Response(
      req.method === "HEAD" ? null : bytes.subarray(range.start, range.end + 1),
      { status: range.status, headers },
    );
  }
  return {
    async audio(req: Request, name: string, piece?: Piece) {
      try {
        return await audio(req, name, piece);
      } catch (error) {
        // Closing the pool cancels outstanding protocol requests.
        if (closed) return new Response(null, { status: 503 });
        throw error;
      }
    },
    select(next: Source | null) {
      for (const job of waiting.splice(0)) job.reject(Error("Installation changed"));
      install = next;
      entries = null;
      last = null;
    },
    mount(map: Catalog["entries"]) {
      entries = new Map(Object.entries(map));
    },
    close() {
      closed = true;
      for (const job of waiting.splice(0)) job.reject(Error("Audio service closed"));
      for (const slot of pool.splice(0))
        slot.promise?.then((worker) => worker.close()).catch(() => {});
    },
  };
}
export { createAudioService };
