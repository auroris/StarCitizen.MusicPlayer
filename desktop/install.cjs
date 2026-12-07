const { ZIP64_HEADER_SIZE, ZIP_TAIL_SIZE, zip64HeaderOffset, directoryBounds } = require("../extractor/zip64-directory.cjs");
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
    const tailSize = Math.min(size, ZIP_TAIL_SIZE);
    const tail = await readFully(f, Buffer.alloc(tailSize), size - tailSize);
    const header = await readFully(f, Buffer.alloc(ZIP64_HEADER_SIZE), zip64HeaderOffset(tail, size));
    const { start, length } = directoryBounds(header, size);
    if (!length) throw Error("Invalid archive directory bounds");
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
