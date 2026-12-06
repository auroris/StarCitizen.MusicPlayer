const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
// The running client can touch Data.p4k without changing its directory.
async function directoryHash(file, size) {
  const f = await fs.open(file, "r");
  try {
    const tail = Buffer.alloc(Math.min(65536 + 128, size));
    await f.read(tail, 0, tail.length, size - tail.length);
    const end = tail.lastIndexOf(Buffer.from([80, 75, 5, 6]));
    if (end < 20 || tail.readUInt32LE(end - 20) !== 0x07064b50)
      throw Error("Unsupported game archive directory");
    const zip64 = Buffer.alloc(56);
    await f.read(zip64, 0, 56, Number(tail.readBigUInt64LE(end - 12)));
    if (zip64.readUInt32LE(0) !== 0x06064b50)
      throw Error("Invalid ZIP64 directory");
    const length = Number(zip64.readBigUInt64LE(40)),
      start = Number(zip64.readBigUInt64LE(48));
    if (!length || start + length > size)
      throw Error("Invalid archive directory bounds");
    const hash = crypto.createHash("sha256");
    for await (const chunk of f.createReadStream({
      start,
      end: start + length - 1,
      highWaterMark: 4 * 1024 * 1024,
      autoClose: false,
    }))
      hash.update(chunk);
    return hash.digest("hex");
  } finally {
    await f.close();
  }
}
async function identify(folder) {
  const archive = path.join(folder, "Data.p4k");
  const [stat, manifest] = await Promise.all([
    fs.stat(archive),
    fs.readFile(path.join(folder, "build_manifest.id"), "utf8"),
  ]);
  const data = JSON.parse(manifest).Data;
  return {
    folder,
    channel: path.basename(folder).toUpperCase(),
    archive,
    size: stat.size,
    mtime: stat.mtimeMs,
    build: data.Version,
    // The leading number is the index layout; raise it when the catalog changes shape.
    key: JSON.stringify([
      5,
      path.resolve(folder),
      data.BuildId,
      stat.size,
      await directoryHash(archive, stat.size),
    ]),
  };
}
module.exports = { identify };
