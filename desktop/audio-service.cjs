const fs = require("node:fs/promises");
const { byteRange } = require("./byte-range.cjs");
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
  const pending = new Map(),
    cache = new Map(),
    checks = new WeakMap(),
    pool = [];
  let cachedBytes = 0;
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
  async function decode(name, entry, source) {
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
      const bytes = await worker.request({ archive: source.archive, entry, passthrough: name.endsWith(".ogg") });
      return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    } finally {
      slot.active = 0;
      waiting.shift()?.resolve();
    }
  }
  async function audio(req, name) {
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
    let bytes = cache.get(key);
    if (bytes) {
      cache.delete(key);
      cache.set(key, bytes);
    } else {
      if (!pending.has(key))
        pending.set(
          key,
          decode(name, entry, source).finally(() => pending.delete(key)),
        );
      bytes = await pending.get(key);
      if (
        source === install &&
        bytes.length <= 300 * 1024 * 1024 &&
        !cache.has(key)
      ) {
        while (cachedBytes + bytes.length > 300 * 1024 * 1024 && cache.size) {
          const k = cache.keys().next().value;
          cachedBytes -= cache.get(k).length;
          cache.delete(k);
        }
        cache.set(key, bytes);
        cachedBytes += bytes.length;
      }
    }
    const headers = {
      "Content-Type": name.endsWith(".ogg") ? "audio/ogg" : "audio/wav",
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
    };
    const range = req.method === "GET" && byteRange(req.headers.get("range"), bytes.length);
    if (range?.status === 416) return new Response(null, range);
    const start = range?.start ?? 0, end = range?.end ?? bytes.length - 1;
    Object.assign(headers, range?.headers);
    headers["Content-Length"] = String(end - start + 1);
    return new Response(
      req.method === "HEAD" ? null : bytes.subarray(start, end + 1),
      { status: range ? 206 : 200, headers },
    );
  }
  return {
    async audio(req, name) {
      try {
        return await audio(req, name);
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
      cache.clear();
      cachedBytes = 0;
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
