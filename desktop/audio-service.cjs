const fs = require("node:fs/promises");
const { identify } = require("./install.cjs");
function createAudioService() {
  let install, entries, decoder;
  const pending = new Map(),
    cache = new Map();
  let cachedBytes = 0;
  async function decode(name, entry, source) {
    const f = await fs.open(source.archive, "r");
    let bytes;
    try {
      if (
        !Number.isSafeInteger(entry.offset) ||
        !Number.isSafeInteger(entry.packed) ||
        entry.offset < 0 ||
        entry.packed <= 0 ||
        entry.offset + entry.packed > source.size
      )
        throw Error("Invalid archive offset");
      bytes = Buffer.alloc(entry.packed);
      let n = 0;
      while (n < bytes.length) {
        const r = await f.read(bytes, n, bytes.length - n, entry.offset + n);
        if (!r.bytesRead) throw Error("Incomplete archive");
        n += r.bytesRead;
      }
    } finally {
      await f.close();
    }
    const { unpack } = await import("../extractor/archive.js");
    bytes = unpack(bytes, entry);
    if (name.endsWith(".ogg")) return bytes;
    decoder ??= import("../extractor/audio.js")
      .then(({ audioWorker }) =>
        audioWorker(() => {
          decoder = null;
        }),
      )
      .catch((error) => {
        decoder = null;
        throw error;
      });
    return Buffer.from(await (await decoder).request({ bytes }));
  }
  async function audio(req, name) {
    const entry = entries?.get(name);
    if (!entry) return new Response(null, { status: 404 });
    const source = install;
    const stat = await fs.stat(source.archive);
    if (stat.size !== source.size || stat.mtimeMs !== source.mtime) {
      const latest = await identify(source.folder);
      if (latest.key !== source.key)
        throw Error("Install changed. Reopen the player to rebuild the index.");
      source.mtime = latest.mtime;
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
    const range = req.headers.get("range");
    let start = 0,
      end = bytes.length - 1;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!m || !(m[1] || m[2])) return new Response(null, { status: 416 });
      start = m[1] ? +m[1] : Math.max(0, bytes.length - Number(m[2]));
      if (m[1] && m[2]) end = Math.min(end, +m[2]);
      if (start > end)
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": "bytes */" + bytes.length },
        });
      headers["Content-Range"] = `bytes ${start}-${end}/${bytes.length}`;
    }
    headers["Content-Length"] = String(end - start + 1);
    return new Response(
      req.method === "HEAD" ? null : bytes.subarray(start, end + 1),
      { status: range ? 206 : 200, headers },
    );
  }
  return {
    audio,
    select(next) {
      install = next;
      entries = null;
      cache.clear();
      cachedBytes = 0;
    },
    mount(map) {
      entries = new Map(Object.entries(map));
    },
    close() {
      decoder?.then((worker) => worker.close()).catch(() => {});
    },
  };
}
module.exports = { createAudioService };
