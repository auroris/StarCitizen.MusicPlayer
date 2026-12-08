import { locateDirectory } from "./zip64-directory.cjs";
import { parseBuildManifest } from "./build-manifest.cjs";
import { entryMetadata } from "./p4k-entry.js";
import { parseCentralDirectory } from "./central-directory.js";
import { MAX_BYTES, recordingDescriptor, recordingReader, unpackEntry } from "./archive-entry.js";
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

export function readRecording(archive, entry) {
  const fd = fs.openSync(archive, "r");
  try {
    if (!Number.isSafeInteger(entry.offset) || entry.offset < 0 ||
        !Number.isSafeInteger(entry.packed) || entry.packed <= 0 || entry.packed > MAX_BYTES ||
        entry.offset > fs.fstatSync(fd).size - entry.packed)
      throw Error("Invalid archive offset");
    return unpack(readAt(fd, entry.offset, entry.packed), entry);
  } finally {
    fs.closeSync(fd);
  }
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

export function unpack(bytes, entry) {
  return unpackEntry(bytes, entry, decrypt, (data, size) =>
    zlib.zstdDecompressSync(data, { maxOutputLength: Math.max(1, size) }));
}

export class Archive {
  constructor(folder, filter = () => true) {
    this.folder = folder;
    this.fd = fs.openSync(path.join(folder, "Data.p4k"), "r");
    try {
      const size = this.size = fs.fstatSync(this.fd).size;
      const { start, length } = locateDirectory(size, (offset, n) => readAt(this.fd, offset, n));
      if (length > MAX_BYTES) throw Error("Invalid archive directory bounds");
      this.files = parseCentralDirectory(readAt(this.fd, start, length), filter);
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
  descriptor(name) {
    return recordingDescriptor(this.files.get(name), this.size, (offset, n) => readAt(this.fd, offset, n));
  }
  read(name) {
    const e = this.descriptor(name);
    return unpack(readAt(this.fd, e.offset, e.packed), e);
  }
  close() {
    if (this.fd == null) return;
    const fd = this.fd;
    this.fd = null;
    fs.closeSync(fd);
  }
}
