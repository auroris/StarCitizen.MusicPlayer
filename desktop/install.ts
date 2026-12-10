import { readTail } from "../extractor/zip64-directory.ts";
import { parseBuildManifest } from "../extractor/build-manifest.ts";
import { INDEX_LAYOUT } from "../src/catalog/catalog-format.ts";
import { atomicWrite } from "./atomic-write.ts";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import type { Catalog } from "../types/catalog.d.ts";

export type Install = Awaited<ReturnType<typeof identify>>;
async function readFully(f: fs.FileHandle, buf: Buffer, offset: number) {
  let pos = 0;
  while (pos < buf.length) {
    const { bytesRead } = await f.read(buf, pos, buf.length - pos, offset + pos);
    if (!bytesRead) throw Error("Unexpected end of game archive");
    pos += bytesRead;
  }
  return buf;
}
// What names the archive with its size (index layout 10): the count of its
// files and the length of its directory, from one read of 64 KB
// (zip64-directory.ts readTail).
async function endRecords(file: string, size: number) {
  const f = await fs.open(file, "r");
  try {
    const { files, length } = await readTail(size, (offset: number, n: number) => readFully(f, Buffer.alloc(n), offset));
    return { files, directorySize: length };
  } finally {
    await f.close();
  }
}
// The fingerprint of the music where an index's `entries` say it is in the
// archive (extractor/music-fingerprint.ts), which install-service.ts checks
// an install's index against in the background.
async function fingerprint(file: string, entries: Catalog["entries"]) {
  const { musicFingerprint } = await import("../extractor/music-fingerprint.ts");
  const f = await fs.open(file, "r");
  try {
    return await musicFingerprint(entries, (offset: number, n: number) => readFully(f, Buffer.alloc(n), offset),
      (bytes: Uint8Array) => crypto.createHash("sha256").update(bytes).digest());
  } finally {
    await f.close();
  }
}
async function identify(folder: string) {
  const archive = path.join(folder, "Data.p4k");
  const [stat, manifest] = await Promise.all([
    fs.stat(archive),
    fs
      .readFile(path.join(folder, "build_manifest.id"), "utf8")
      .catch((e) => (e.code === "ENOENT" ? null : Promise.reject(e))),
  ]);
  if (!stat.isFile()) throw Error("Data.p4k must be a file");
  let build: ReturnType<typeof parseBuildManifest> = { version: null, buildId: null };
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
      ...(await endRecords(archive, stat.size)),
    }),
  };
}
// The leading number is the index layout (src/catalog/catalog-format.ts says
// when to raise it). The size, file count and directory length are what make
// an index this archive's; the folder and build id say which install it is.
function installKey({ folder, buildId = null, size, files, directorySize }: { folder: string; buildId?: string | number | null; size: number; files: number; directorySize: number }) {
  return JSON.stringify([INDEX_LAYOUT, path.resolve(folder), buildId ?? null, size, files, directorySize]);
}
// The old settings format stored the most recent successful native picker result.
// A corrupt or malformed file authorizes nothing; the next Add installation replaces it.
async function selectedFolders(settings: string): Promise<string[]> {
  let saved;
  try {
    saved = JSON.parse(await fs.readFile(settings, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return [];
    throw error;
  }
  const folders = typeof saved === "string" ? [saved] : saved;
  if (!Array.isArray(folders) || !folders.every(dir => typeof dir === "string" && path.isAbsolute(dir)))
    return [];
  return folders;
}

// identify is injectable for tests; the default reads the real installation.
async function selectInstall(settings: string, choice: string | boolean | undefined, pickFolder: () => Promise<string | null>, { identify: identifyFolder = identify } = {}) {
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
      catch (error) { if (!["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error; }
    }
    return null;
  }
  if (typeof choice !== "string" || !path.isAbsolute(choice) || !folders.some(dir => path.relative(dir, choice) === ""))
    throw Error("Select this folder using Add installation before opening it.");
  return identifyFolder(path.resolve(choice));
}
export { identify, selectInstall, installKey, fingerprint };
