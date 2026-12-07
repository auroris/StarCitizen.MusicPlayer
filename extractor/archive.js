import { locateDirectory } from "./zip64-directory.cjs";
import { parseBuildManifest } from "./build-manifest.cjs";
import { entryMetadata } from "./p4k-entry.js";
import { parseCentralDirectory } from "./central-directory.js";
import { ZSTD_MAGIC, zstdFramesEnd } from "./zstd-frames.js";
export { entryMetadata };
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";

const MAX_BYTES = 512 * 1024 * 1024;

export const musicPath = (name) =>
  /wwise|music|gameaudio|\.ogg|soundbank|jukebox|soundtrack|\.(?:bnk|wem)$/i.test(name);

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

export function unpack(bytes, entry) {
  if (!Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > MAX_BYTES || bytes.length > MAX_BYTES)
    throw Error("Unsupported archive entry size");
  if (entry.encrypted) {
    const aes = crypto.createDecipheriv(
      "aes-128-cbc",
      Buffer.from("5e7a2002302eeb1a3bb617c30fde1e47", "hex"),
      Buffer.alloc(16),
    );
    aes.setAutoPadding(false);
    bytes = Buffer.concat([aes.update(bytes), aes.final()]);
  }
  if (entry.method === 100) {
    // Encrypted frames can have alignment padding after the compressed data.
    if (entry.encrypted && bytes.length >= 4 && bytes.readUInt32LE() === ZSTD_MAGIC)
      bytes = bytes.subarray(0, zstdFramesEnd(bytes));
    bytes = zlib.zstdDecompressSync(bytes, { maxOutputLength: Math.max(1, entry.size) });
  } else if (entry.method !== 0)
    throw Error("Unsupported archive compression " + entry.method);
  if (bytes.length < entry.size) throw Error("Incomplete archive entry");
  if (entry.start === undefined) return bytes.subarray(0, entry.size);
  if (
    !Number.isSafeInteger(entry.start) ||
    !Number.isSafeInteger(entry.length) ||
    entry.start < 0 ||
    entry.length < 0 ||
    entry.start + entry.length > entry.size
  )
    throw Error("Invalid archive slice bounds");
  return bytes.subarray(entry.start, entry.start + entry.length);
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
    const { header, packed, size, method, encrypted } = this.files.get(name);
    if (header > this.size - 30 || packed > MAX_BYTES || size > MAX_BYTES) throw Error("Invalid archive entry bounds");
    const local = readAt(this.fd, header, 30);
    const signature = local.readUInt32LE();
    if (signature !== 0x04034b50 && signature !== 0x14034b50) throw Error("Invalid local archive header");
    const offset = header + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
    if (offset > this.size - packed) throw Error("Invalid archive data bounds");
    return {
      offset,
      packed,
      size,
      method,
      encrypted,
    };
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
