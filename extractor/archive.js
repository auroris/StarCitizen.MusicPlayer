import { readTail } from "./zip64-directory.cjs";
import { parseBuildManifest } from "./build-manifest.cjs";
import { entryMetadata } from "./p4k-entry.js";
import { parseCentralDirectory } from "./central-directory.js";
import {
  MAX_BYTES, RECORDINGS, gatherEntries, peekEntry, prefetchEntries, readEntry, recordingDescriptor, recordingReader, unpackEntry,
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
  descriptor(name) {
    return recordingDescriptor(this.files.get(name), this.size, this.gathered ?? this.readAt);
  }
  // All of an entry, unpacked.
  read(name) {
    return readEntry(this.files.get(name), this.size, this.gathered ?? this.readAt, this.unpack);
  }
  // A round of reads (rounds.js): the entries `whole` names, when they are
  // read whole, and the heads of those `heads` names, when they are peeked
  // at, read in as few reads as their places in the archive allow
  // (gatherEntries), until the function this answers with is called.
  gather({ whole = [], heads = [] }) {
    const gathered = (this.gathered = gatherEntries(this.entries(whole), this.size, this.readAt, this.entries(heads)));
    return () => {
      if (this.gathered === gathered) this.gathered = null;
    };
  }
  // The same, the reads made now, several at once: a promise of that
  // function.
  async prefetch({ whole = [], heads = [] }) {
    const fd = this.fd,
      read = (offset, n) => readAsync(fd, offset, n);
    const gathered = (this.gathered = await prefetchEntries(this.entries(whole), this.size, this.readAt,
      this.countAsync ? this.countAsync(read) : read, this.entries(heads)));
    return () => {
      if (this.gathered === gathered) this.gathered = null;
    };
  }
  entries(names) {
    return names.map((name) => this.files.get(name)).filter(Boolean);
  }
  // An entry to read in part: { descriptor, recording() } (peekEntry).
  peek(name) {
    return peekEntry(this.files.get(name), this.size, this.gathered ?? this.readAt, this.unpack);
  }
  close() {
    if (this.fd == null) return;
    const fd = this.fd;
    this.fd = null;
    fs.closeSync(fd);
  }
}
