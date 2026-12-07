const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
async function readFully(f, buf, offset) {
  let pos = 0;
  while (pos < buf.length) {
    const { bytesRead } = await f.read(buf, pos, buf.length - pos, offset + pos);
    if (!bytesRead) throw Error("Unexpected end of game archive");
    pos += bytesRead;
  }
  return buf;
}
// The running client can touch Data.p4k without changing its directory.
async function directoryHash(file, size) {
  const f = await fs.open(file, "r");
  try {
    const tail = await readFully(
      f,
      Buffer.alloc(Math.min(65536 + 128, size)),
      size - Math.min(65536 + 128, size),
    );
    const end = tail.lastIndexOf(Buffer.from([80, 75, 5, 6]));
    if (end < 20 || tail.readUInt32LE(end - 20) !== 0x07064b50)
      throw Error("Unsupported game archive directory");
    const offset = Number(tail.readBigUInt64LE(end - 12));
    if (!Number.isSafeInteger(offset) || offset > size - 56) throw Error("Invalid ZIP64 offset");
    const zip64 = await readFully(
      f,
      Buffer.alloc(56),
      offset,
    );
    if (zip64.readUInt32LE(0) !== 0x06064b50)
      throw Error("Invalid ZIP64 directory");
    const length = Number(zip64.readBigUInt64LE(40)),
      start = Number(zip64.readBigUInt64LE(48));
    if (!length || !Number.isSafeInteger(length) || !Number.isSafeInteger(start) || start > size - length)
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
    fs
      .readFile(path.join(folder, "build_manifest.id"), "utf8")
      .catch((e) => (e.code === "ENOENT" ? null : Promise.reject(e))),
  ]);
  if (!stat.isFile()) throw Error("Data.p4k must be a file");
  let data;
  try { data = JSON.parse(manifest)?.Data; } catch { /* The archive still identifies the build. */ }
  return {
    folder,
    channel: path.basename(folder).toUpperCase(),
    archive,
    size: stat.size,
    mtime: stat.mtimeMs,
    build: data?.Version ?? null,
    // The leading number is the index layout; raise it when the catalog changes shape.
    key: JSON.stringify([
      7,
      path.resolve(folder),
      data?.BuildId ?? null,
      stat.size,
      await directoryHash(archive, stat.size),
    ]),
  };
}
// The old settings format stored the most recent successful native picker result.
// A corrupt or malformed file authorizes nothing; the next Add installation replaces it.
async function selectedFolders(settings) {
  let saved;
  try {
    saved = JSON.parse(await fs.readFile(settings, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return [];
    throw error;
  }
  const folders = typeof saved === "string" ? [saved] : saved;
  if (!Array.isArray(folders) || !folders.every(dir => typeof dir === "string" && path.isAbsolute(dir)))
    return [];
  return folders;
}

async function selectInstall(settings, choice, pickFolder) {
  if (choice === true) {
    const folder = await pickFolder();
    if (!folder) return null;
    const next = await identify(folder);
    const folders = await selectedFolders(settings);
    const tmp = settings + "." + crypto.randomUUID() + ".tmp";
    await fs.mkdir(path.dirname(settings), { recursive: true });
    try {
      await fs.writeFile(tmp, JSON.stringify([...folders.filter(dir => path.relative(dir, folder) !== ""), folder]));
      await fs.rename(tmp, settings);
    } finally {
      await fs.rm(tmp, { force: true }).catch(() => {});
    }
    return next;
  }
  const folders = await selectedFolders(settings);
  if (choice === false || choice === undefined) {
    for (const folder of folders.reverse()) {
      try { return await identify(folder); }
      catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
    }
    return null;
  }
  if (typeof choice !== "string" || !path.isAbsolute(choice) || !folders.some(dir => path.relative(dir, choice) === ""))
    throw Error("Select this folder using Add installation before opening it.");
  return identify(choice);
}
module.exports = { identify, selectInstall };
