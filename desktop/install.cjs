const { readTail } = require("../extractor/zip64-directory.cjs");
const { parseBuildManifest } = require("../extractor/build-manifest.cjs");
const { INDEX_LAYOUT } = require("../extractor/index-layout.cjs");
const { atomicWrite } = require("./atomic-write.cjs");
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
// What names the archive with its size (index layout 9): the SHA-256 of its
// tail, one read of 64 KB (zip64-directory.cjs readTail).
async function tailHash(file, size) {
  const f = await fs.open(file, "r");
  try {
    const { tail } = await readTail(size, (offset, n) => readFully(f, Buffer.alloc(n), offset));
    return crypto.createHash("sha256").update(tail).digest("hex");
  } finally {
    await f.close();
  }
}
// The SHA-256 of the central directory, which install-service.cjs checks an
// install's index against in the background. The running client can touch
// Data.p4k without changing its directory.
async function directoryHash(file, size) {
  const f = await fs.open(file, "r");
  try {
    const { start, length } = await readTail(size, (offset, n) => readFully(f, Buffer.alloc(n), offset));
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
  let build = { version: null, buildId: null };
  try { build = parseBuildManifest(manifest); } catch { /* The archive still identifies the build. */ }
  return {
    folder,
    channel: path.basename(folder).toUpperCase(),
    archive,
    size: stat.size,
    mtime: stat.mtimeMs,
    build: build.version,
    key: installKey({
      folder,
      buildId: build.buildId,
      size: stat.size,
      hash: await tailHash(archive, stat.size),
    }),
  };
}
// The leading number is the index layout (extractor/index-layout.cjs says
// when to raise it). The size and tail hash are what make an index this
// archive's; the folder and build id say which install it is.
function installKey({ folder, buildId = null, size, hash }) {
  return JSON.stringify([INDEX_LAYOUT, path.resolve(folder), buildId ?? null, size, hash]);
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

// identify is injectable for tests; the default reads the real installation.
async function selectInstall(settings, choice, pickFolder, { identify: identifyFolder = identify } = {}) {
  if (choice === true) {
    const folder = await pickFolder();
    if (!folder) return null;
    const next = await identifyFolder(folder);
    const folders = await selectedFolders(settings);
    await atomicWrite(settings, JSON.stringify([...folders.filter(dir => path.relative(dir, folder) !== ""), folder]));
    return next;
  }
  const folders = await selectedFolders(settings);
  if (choice === false || choice === undefined) {
    for (const folder of folders.reverse()) {
      try { return await identifyFolder(folder); }
      catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
    }
    return null;
  }
  if (typeof choice !== "string" || !path.isAbsolute(choice) || !folders.some(dir => path.relative(dir, choice) === ""))
    throw Error("Select this folder using Add installation before opening it.");
  return identifyFolder(choice);
}
module.exports = { identify, selectInstall, installKey, directoryHash };
