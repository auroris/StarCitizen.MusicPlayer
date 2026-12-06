// The install, index and mount steps behind the renderer's bridge. Electron,
// the worker and the disk are passed in so their ordering can be tested.
function createInstallService({
  select,
  identify,
  startWorker,
  localEntries,
  audioService,
  onProgress,
}) {
  let install = null,
    indexing = null;
  // A worker that fails to stop must not fail or stall whoever stopped it.
  const stop = async (worker) => {
    try {
      await worker?.terminate();
    } catch {}
  };
  return {
    async install(choose) {
      if (indexing) throw Error("Indexing is already running.");
      const next = await select(choose);
      if (!next) return null;
      if (indexing) throw Error("Indexing is already running.");
      install = next;
      audioService.select(next);
      return {
        key: next.key,
        build: next.build,
        channel: next.channel,
        folder: next.folder,
      };
    },
    async index(key) {
      const target = install;
      if (indexing || key !== target?.key) throw Error("Invalid index request");
      let finish;
      const job = (indexing = {
        worker: null,
        cancelled: false,
        finished: new Promise((resolve) => (finish = resolve)),
      });
      try {
        const catalog = await new Promise((resolve, reject) => {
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
        return catalog;
      } finally {
        await stop(job.worker);
        indexing = null;
        finish();
      }
    },
    async mount(key, map) {
      if (key === null) {
        // The renderer sends this only on startup, so a running index belongs to
        // a page that reloaded and can no longer receive its catalog.
        if (indexing) {
          indexing.cancelled = true;
          stop(indexing.worker);
          await indexing.finished;
        }
        install = null;
        audioService.select(null);
        return true;
      }
      if (key !== install?.key) throw Error("Archive changed");
      if (!(await localEntries(key).matches(map))) return false;
      if (key !== install?.key) throw Error("Archive changed");
      audioService.mount(map);
      return true;
    },
    close() {
      stop(indexing?.worker);
    },
  };
}
module.exports = { createInstallService };
