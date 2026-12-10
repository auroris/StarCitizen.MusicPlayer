// The install, index and mount steps behind the renderer's bridge. Electron,
// the worker and the disk are passed in so their ordering can be tested.
import type { Worker } from "node:worker_threads";
import type { Install, identify, fingerprint as fingerprintMusic } from "./install.ts";
import type { Progress } from "../extractor/catalog.ts";
import type { Catalog } from "../types/catalog.d.ts";
import type { entryDigest } from "./entry-digest.ts";
import type { createAudioService } from "./audio-service.ts";
type Entries = Catalog["entries"];
type CheckTarget = Pick<Install, "key" | "archive" | "mtime"> & { entries: Entries; signal?: AbortSignal };
type LocalEntries = (key: string) => ReturnType<typeof entryDigest>;
interface InstallServices {
  select(choice: string | boolean): Promise<Install | null>;
  identify: typeof identify;
  startWorker(folder: string): Worker;
  localEntries: LocalEntries;
  audioService: ReturnType<typeof createAudioService>;
  onProgress(progress: Progress): void;
  checkMusic?: ((source: CheckTarget) => Promise<unknown>) | null;
  checkDelay?: number;
}
type Job = { worker: Worker | null; finished: Promise<void>; cancelled: boolean };
function createInstallService({
  select,
  identify,
  startWorker,
  localEntries,
  audioService,
  onProgress,
  checkMusic = null,
  checkDelay = CHECK_DELAY,
}: InstallServices) {
  let install: Install | null = null,
    indexing: Job | null = null, picker: object | null = null, closed = false, resetting = 0;
  // The music's check, a few seconds after an install's index is mounted or
  // made, once for each (musicCheck, below).
  let pending: AbortController | undefined;
  const check = (target: Install, entries: Entries) => {
    if (!checkMusic) return;
    pending?.abort();
    const controller = pending = new AbortController();
    const timer = setTimeout(() => {
      checkMusic({ ...target, entries, signal: controller.signal }).catch(() => {});
    }, checkDelay);
    controller.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    timer.unref?.();
  };
  // A worker that fails to stop must not fail or stall whoever stopped it.
  const stop = async (worker?: Worker | null) => {
    try {
      await worker?.terminate();
    } catch {}
  };
  return {
    async install(choose: string | boolean) {
      if (indexing) throw Error("Indexing is already running.");
      if (closed || resetting || picker) throw Error("Installation selection unavailable");
      const selection = picker = {};
      let next;
      try {
        next = await select(choose);
        if (picker !== selection) return null;
      } finally {
        if (picker === selection) picker = null;
      }
      if (!next) return null;
      if (indexing) throw Error("Indexing is already running.");
      pending?.abort();
      install = next;
      audioService.select(next);
      return {
        key: next.key,
        build: next.build,
        channel: next.channel,
        folder: next.folder,
      };
    },
    async index(key: string) {
      const target = install;
      if (closed || resetting || !target || indexing || key !== target.key) throw Error("Invalid index request");
      const { promise: finished, resolve: finish } = Promise.withResolvers<void>();
      const job: Job = {
        worker: null,
        cancelled: false,
        finished,
      };
      indexing = job;
      try {
        const catalog = await new Promise<Catalog>((resolve, reject) => {
          job.worker = startWorker(target.folder);
          job.worker.on("message", ({ progress, catalog }) => {
            if (catalog) resolve(catalog);
            else if (!job.cancelled) onProgress(progress);
          });
          job.worker.once("error", reject);
          job.worker.once("exit", (code) =>
            reject(
              Error("Indexer exited before returning a catalog (" + code + ")"),
            ),
          );
        });
        if ((await identify(target.folder)).key !== key)
          throw Error("The game updated while indexing. Reopen the player.");
        if (job.cancelled) throw Error("Indexing was cancelled.");
        await localEntries(key).record(catalog.entries);
        check(target, catalog.entries);
        return catalog;
      } finally {
        await stop(job.worker);
        indexing = null;
        finish();
      }
    },
    async mount(key: string | null, map?: Entries) {
      if (closed) throw Error("Install service closed");
      if (key === null) {
        pending?.abort();
        picker = null;
        resetting++;
        // The renderer sends this only on startup, so a running index belongs to
        // a page that reloaded and can no longer receive its catalog.
        if (indexing) {
          indexing.cancelled = true;
          stop(indexing.worker);
          await indexing.finished;
        }
        install = null;
        audioService.select(null);
        resetting--;
        return true;
      }
      const target = install;
      if (resetting || !target || key !== target.key) throw Error("Archive changed");
      if (!map || !(await localEntries(key).matches(map))) return false;
      if (closed || resetting || install !== target) throw Error("Archive changed");
      audioService.mount(map);
      check(target, map);
      return true;
    },
    close() {
      pending?.abort();
      closed = true;
      picker = null;
      if (indexing) indexing.cancelled = true;
      stop(indexing?.worker);
    },
  };
}
// An install is known by its size and what its end records say (install.ts),
// so its index is checked in the background against the music where it says
// the recordings are (extractor/music-fingerprint.ts; fingerprint(archive,
// entries) is a promise of it): the first time the fingerprint is kept, and
// when the archive's modification time has changed since, it is made again
// and compared. One that differs is no longer the install's index: it is
// forgotten, so the next start indexes anew, and `onMismatch` says so. A
// changed time alone never stops an index mounting.
const CHECK_DELAY = 3000;
function musicCheck({ localEntries, fingerprint, onMismatch = () => {} }: { localEntries: LocalEntries; fingerprint: typeof fingerprintMusic; onMismatch?(miss: { key: string; expected: string; found: string }): void }) {
  return async ({ key, archive, mtime, entries, signal }: CheckTarget) => {
    const store = localEntries(key);
    const known = await store.music();
    signal?.throwIfAborted();
    if (known && known.mtime === mtime) return "checked";
    const found = await fingerprint(archive, entries);
    signal?.throwIfAborted();
    if (known && known.music !== found) {
      await store.forget();
      signal?.throwIfAborted();
      onMismatch({ key, expected: known.music, found });
      return "miss";
    }
    await store.recordMusic({ music: found, mtime });
    return known ? "checked" : "kept";
  };
}
export { createInstallService, musicCheck, CHECK_DELAY };
