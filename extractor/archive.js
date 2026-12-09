import { readTail } from "./zip64-directory.cjs";
import { parseBuildManifest } from "./build-manifest.cjs";
import { entryMetadata } from "./p4k-entry.js";
import { parseCentralDirectory } from "./central-directory.js";
import {
  MAX_BYTES, RECORDINGS, indexableArchive, recordingReader, unpackEntry,
} from "./archive-entry.js";
export { musicPath } from "./archive-entry.js";
export { entryMetadata };
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";

// Node 22's zstd decoder stops after the first frame, which truncates
// multi-frame Data.p4k entries without an error.
if (Number(process.versions.node.split(".")[0]) < 24) {
  throw Error(`Node.js 24 or newer is required (running ${process.versions.node})`);
}

function readAt(fd, offset, length) {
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
async function readAsync(fd, offset, length) {
  const bytes = Buffer.allocUnsafe(length);
  let pos = 0;
  while (pos < length) {
    const { bytesRead } = await new Promise((resolve, reject) =>
      fs.read(fd, bytes, pos, length - pos, offset + pos, (error, bytesRead) => (error ? reject(error) : resolve({ bytesRead }))));
    if (!bytesRead) throw Error("Unexpected end of Data.p4k");
    pos += bytesRead;
  }
  return bytes;
}

// A recording in the archive, to read ({ size, read }, see recordingReader);
// close() when done.
export function openRecording(archive, entry) {
  const fd = fs.openSync(archive, "r");
  try {
    const reader = recordingReader(entry, fs.fstatSync(fd).size, (offset, n) => readAt(fd, offset, n), unpack);
    return { read: reader.read, get size() { return reader.size; }, close: () => fs.closeSync(fd) };
  } catch (e) {
    fs.closeSync(fd);
    throw e;
  }
}

function decrypt(bytes) {
  const aes = crypto.createDecipheriv("aes-128-cbc",
    Buffer.from("5e7a2002302eeb1a3bb617c30fde1e47", "hex"), Buffer.alloc(16));
  aes.setAutoPadding(false);
  return Buffer.concat([aes.update(bytes), aes.final()]);
}

const inflate = (data, size) =>
  zlib.zstdDecompressSync(data, { maxOutputLength: Math.max(1, size) });

export function unpack(bytes, entry) {
  return unpackEntry(bytes, entry, decrypt, inflate);
}

export class Archive {
  // `profile` (extractor/profile.js), when given, is told the stages of
  // opening the archive and counts what is read and unpacked from it.
  constructor(folder, filter = () => true, { profile } = {}) {
    this.folder = folder;
    this.fd = fs.openSync(path.join(folder, "Data.p4k"), "r");
    const read = (offset, n) => readAt(this.fd, offset, n);
    this.readAt = profile ? profile.count("read", read) : read;
    this.countAsync = profile && ((fn) => profile.count("read", fn));
    if (profile) {
      const counted = [profile.count("decrypt", decrypt), profile.count("inflate", inflate)];
      this.unpack = (bytes, entry) => unpackEntry(bytes, entry, ...counted);
    } else this.unpack = unpack;
    try {
      const size = this.size = fs.fstatSync(this.fd).size;
      profile?.stage("locate");
      const { tail, start, length } = readTail(size, this.readAt);
      if (length > MAX_BYTES) throw Error("Invalid archive directory bounds");
      this.tail = tail;
      this.directory = { start, length };
      profile?.stage("directory");
      const bytes = this.readAt(start, length);
      profile?.stage("parse");
      // By name, to read as a Map; recordings are made as they are asked for.
      this.files = parseCentralDirectory(bytes, filter, RECORDINGS);
      profile?.stage();
      // descriptor(), read(), peek() and prefetch() as every host has them.
      const fd = this.fd,
        later = (offset, n) => readAsync(fd, offset, n);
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
      return parseBuildManifest(fs.readFileSync(manifest)).version;
    } catch (error) {
      if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
      throw error;
    }
  }
  // The SHA-256 of the archive's tail, which with its size says which archive
  // this is wherever it is opened (desktop/install.cjs hashes the same bytes).
  tailHash() {
    return crypto.createHash("sha256").update(this.tail).digest("hex");
  }
  // The SHA-256 of the central directory, which the players check an index
  // known by its tail against, in the background (`directory` in a snapshot).
  directoryHash() {
    const { start, length } = this.directory;
    return crypto.createHash("sha256").update(readAt(this.fd, start, length)).digest("hex");
  }
  close() {
    if (this.fd == null) return;
    const fd = this.fd;
    this.fd = null;
    fs.closeSync(fd);
  }
}
