const fs = require("node:fs/promises");
const { NOSNIFF, rangeResponse } = require("./http-policy.cjs");
const os = require("node:os");
const { identify } = require("./install.cjs");
function createAudioService({
  maxWorkers = Math.min(4, Math.max(1, os.availableParallelism?.() ?? os.cpus().length)),
  startWorker,
  identifyInstall = identify,
} = {}) {
  let install, entries, closed = false;
  const waiting = [];
  const changed = "Install changed. Reopen the player to rebuild the index.";
  // The whole recording served last stays for the byte ranges an audio
  // element asks of it one after another. Nothing else is kept: pieces are
  // decoded as they are asked for and belong to whoever asked.
  let last = null;
  const pending = new Map(),
    checks = new WeakMap(),
    pool = [];
  function spawnWorker() {
    const slot = { active: 0, promise: null };
    const remove = () => {
      const i = pool.indexOf(slot);
      if (i >= 0) pool.splice(i, 1);
    };
    slot.promise = (
      startWorker
        ? Promise.resolve(startWorker(remove))
        : import("../extractor/audio.js").then(({ audioWorker }) =>
            audioWorker(remove, { lazyDecoder: true }),
          )
    ).catch((error) => {
      remove();
      throw error;
    });
    pool.push(slot);
    return slot;
  }
  // The whole recording as WAV (or its own bytes for .ogg); with `piece`
  // ({ from, frames }), { wav, piece } for those frames when it can be cut.
  async function decode(name, entry, source, piece) {
    let slot;
    for (;;) {
      if (closed) throw Error("Audio service closed");
      if (source !== install || source.changed) throw Error(changed);
      slot = pool.find(candidate => !candidate.active);
      if (!slot && pool.length < maxWorkers) slot = spawnWorker();
      if (slot) break;
      await new Promise((resolve, reject) => waiting.push({ resolve, reject }));
    }
    slot.active = 1;
    try {
      const worker = await slot.promise;
      if (closed) throw Error("Audio service closed");
      const reply = await worker.request({ archive: source.archive, entry, passthrough: name.endsWith(".ogg"), piece });
      const bytes = reply.wav ?? reply;
      const wav = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return reply.piece ? { wav, piece: reply.piece } : wav;
    } finally {
      slot.active = 0;
      waiting.shift()?.resolve();
    }
  }
  async function audio(req, name, piece) {
    if (closed) throw Error("Audio service closed");
    const entry = entries?.get(name);
    if (!entry) return new Response(null, { status: 404 });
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
        return new Response(cut.wav, {
          headers: {
            "Content-Type": "audio/wav",
            "Cache-Control": "no-store",
            "X-Audio-Piece": [cut.piece.start, cut.piece.frames, cut.piece.total].join(" "),
            ...NOSNIFF,
          },
        });
      // It cannot be cut: the answer is the whole recording.
      if (source === install) last = { key, bytes: cut };
    }
    let bytes = last?.key === key ? last.bytes : null;
    if (!bytes) {
      if (!pending.has(key))
        pending.set(
          key,
          decode(name, entry, source).finally(() => pending.delete(key)),
        );
      bytes = await pending.get(key);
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
    async audio(req, name, piece) {
      try {
        return await audio(req, name, piece);
      } catch (error) {
        // Closing the pool cancels outstanding protocol requests.
        if (closed) return new Response(null, { status: 503 });
        throw error;
      }
    },
    select(next) {
      for (const job of waiting.splice(0)) job.reject(Error("Installation changed"));
      install = next;
      entries = null;
      last = null;
    },
    mount(map) {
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
module.exports = { createAudioService };
