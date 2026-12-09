import type { ArchiveEntry } from "../types/catalog.d.ts";
import type { NameFilter } from "./name-test.ts";
import type { IndexableArchive } from "./archive-entry.ts";
import type { ReadAsync, ReadAt } from "./gathered-reads.ts";
import type { profiler } from "./profile.ts";

import { readTail } from "./zip64-directory.ts";
import { parseBuildManifest } from "./build-manifest.ts";
import { parseCentralDirectory } from "./central-directory.ts";
import {
  ENTRY_KEY, MAX_BYTES, RECORDINGS, indexableArchive, recordingReader, unpackEntry,
} from "./archive-entry.ts";
export { musicPath } from "./archive-entry.ts";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";

// Node 22's zstd decoder stops after the first frame, which truncates
// multi-frame Data.p4k entries without an error.
if (Number(process.versions.node.split(".")[0]) < 24) {
  throw Error(`Node.js 24 or newer is required (running ${process.versions.node})`);
}

function readAt(fd: number, offset: number, length: number) {
  const bytes = Buffer.allocUnsafe(length);
  let pos = 0;
  while (pos < length) {
    const n = fs.readSync(fd, bytes, pos, length - pos, offset + pos);
    if (!n) throw Error("Unexpected end of Data.p4k");
    pos += n;
  }
  return bytes;
}

// The same, without waiting for it: a promise of the bytes.
async function readAsync(fd: number, offset: number, length: number) {
  const bytes = Buffer.allocUnsafe(length);
  let pos = 0;
  while (pos < length) {
    const { bytesRead } = await new Promise<{bytesRead: number}>((resolve, reject) =>
      fs.read(fd, bytes, pos, length - pos, offset + pos, (error, bytesRead) => (error ? reject(error) : resolve({ bytesRead }))));
    if (!bytesRead) throw Error("Unexpected end of Data.p4k");
    pos += bytesRead;
  }
  return bytes;
}

// A recording in the archive, to read ({ size, read }, see recordingReader);
// close() when done.
export function openRecording(archive: string, entry: ArchiveEntry) {
  const fd = fs.openSync(archive, "r");
  try {
    const reader = recordingReader(entry, fs.fstatSync(fd).size, (offset, n) => readAt(fd, offset, n), unpack);
    return { read: reader.read, get size() { return reader.size; }, close: () => fs.closeSync(fd) };
  } catch (e) {
    fs.closeSync(fd);
    throw e;
  }
}

function decrypt(bytes: Buffer) {
  const aes = crypto.createDecipheriv("aes-128-cbc",
    Buffer.from(ENTRY_KEY, "hex"), Buffer.alloc(16));
  aes.setAutoPadding(false);
  return Buffer.concat([aes.update(bytes), aes.final()]);
}

const inflate = (data: Buffer, size: number) =>
  zlib.zstdDecompressSync(data, { maxOutputLength: Math.max(1, size) });

export function unpack(bytes: Buffer, entry: ArchiveEntry) {
  return unpackEntry(bytes, entry, decrypt, inflate);
}

export class Archive {
  readonly folder: string;
  fd: number | null;
  readAt: ReadAt;
  countAsync?: (fn: ReadAsync) => ReadAsync;
  unpack: typeof unpack;
  size: number;
  directory: { start: number; length: number; files: number };
  files: IndexableArchive["files"];
  descriptor!: IndexableArchive["descriptor"];
  read!: IndexableArchive["read"];
  peek!: IndexableArchive["peek"];
  prefetch?: IndexableArchive["prefetch"];

  // `profile` (extractor/profile.ts), when given, is told the stages of
  // opening the archive and counts what is read and unpacked from it.
  constructor(folder: string, filter: NameFilter = () => true, { profile }: { profile?: ReturnType<typeof profiler> } = {}) {
    this.folder = folder;
    this.fd = fs.openSync(path.join(folder, "Data.p4k"), "r");
    const read = (offset: number, n: number) => readAt(this.fd!, offset, n);
    this.readAt = profile ? profile.count("read", read) : read;
    this.countAsync = profile && ((fn) => profile.count("read", fn));
    if (profile) {
      const counted = [profile.count("decrypt", decrypt), profile.count("inflate", inflate)] as const;
      this.unpack = (bytes, entry) => unpackEntry(bytes, entry, ...counted);
    } else this.unpack = unpack;
    try {
      const size = this.size = fs.fstatSync(this.fd).size;
      profile?.stage("locate");
      const { start, length, files } = readTail(size, this.readAt);
      if (length > MAX_BYTES) throw Error("Invalid archive directory bounds");
      // Where the directory lies, and how many files it lists: with the size,
      // what names the archive (src/catalog/index-snapshot.ts).
      this.directory = { start, length, files };
      profile?.stage("directory");
      const bytes = this.readAt(start, length);
      profile?.stage("parse");
      // By name, to read as a Map; recordings are made as they are asked for.
      this.files = parseCentralDirectory(bytes, filter, RECORDINGS);
      profile?.stage();
      // descriptor(), read(), peek() and prefetch() as every host has them.
      const fd = this.fd,
        later = (offset: number, n: number) => readAsync(fd, offset, n);
      const { descriptor, read, peek, prefetch } = indexableArchive({
        // this.readAt asked for each time, so that a test may count reads.
        files: this.files, size, readAt: (offset, n) => this.readAt(offset, n), unpack: this.unpack,
        readAsync: this.countAsync ? this.countAsync(later) : later,
      });
      Object.assign(this, { descriptor, read, peek, prefetch });
    } catch (e) {
      this.close();
      throw e;
    }
  }
  get build() {
    const manifest = path.join(this.folder, "build_manifest.id");
    try {
      return parseBuildManifest(fs.readFileSync(manifest, "utf8")).version;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return null;
      throw error;
    }
  }
  close() {
    if (this.fd == null) return;
    const fd = this.fd;
    this.fd = null;
    fs.closeSync(fd);
  }
}
