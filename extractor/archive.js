import { ZIP64_HEADER_SIZE, ZIP_TAIL_SIZE, zip64HeaderOffset, directoryBounds } from "./zip64-directory.cjs";
import { entryMetadata } from "./p4k-entry.js";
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
    if (entry.encrypted && bytes.length >= 4 && bytes.readUInt32LE() === 0xfd2fb528) {
      let end = 0;
      do {
        if (end + 5 > bytes.length) throw Error("Truncated Zstandard frame");
        const descriptor = bytes[end + 4],
          single = Boolean(descriptor & 32);
        end +=
          5 +
          (single ? 0 : 1) +
          [0, 1, 2, 4][descriptor & 3] +
          [single ? 1 : 0, 2, 4, 8][descriptor >>> 6];
        if (end > bytes.length) throw Error("Truncated Zstandard frame");
        let block;
        do {
          if (end + 3 > bytes.length) throw Error("Truncated Zstandard frame");
          block = bytes.readUIntLE(end, 3);
          end += 3 + (((block >>> 1) & 3) === 1 ? 1 : block >>> 3);
          if (end > bytes.length) throw Error("Truncated Zstandard frame");
        } while (!(block & 1));
        if (descriptor & 4) end += 4;
        if (end > bytes.length) throw Error("Truncated Zstandard frame");
      } while (
        end + 4 <= bytes.length &&
        bytes.readUInt32LE(end) === 0xfd2fb528
      );
      bytes = bytes.subarray(0, end);
    }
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
      const tailSize = Math.min(size, ZIP_TAIL_SIZE);
      const tail = readAt(this.fd, size - tailSize, tailSize);
      const header = readAt(this.fd, zip64HeaderOffset(tail, size), ZIP64_HEADER_SIZE);
      const { start, length } = directoryBounds(header, size);
      if (length > MAX_BYTES) throw Error("Invalid archive directory bounds");
      const dir = readAt(this.fd, start, length);
      this.files = new Map();
      for (let p = 0; p < dir.length; ) {
        if (p + 46 > dir.length) throw Error("Truncated archive directory");
        if (dir.readUInt32LE(p) !== 0x02014b50)
          throw Error("Invalid central directory entry");
        const nameLength = dir.readUInt16LE(p + 28),
          extraLength = dir.readUInt16LE(p + 30);
        const x = p + 46 + nameLength,
          next = x + extraLength + dir.readUInt16LE(p + 32);
        if (next > dir.length) throw Error("Truncated archive directory");
        const name = dir.toString("utf8", p + 46, x).replaceAll("\\", "/");
        if (filter(name) && !name.endsWith("/")) {
          if (
            name.startsWith("/") ||
            name.includes(":") ||
            name.split("/").some((v) => v === ".." || v === ".")
          )
            throw Error("Invalid archive path");
          this.files.set(name, {
            ...entryMetadata(dir, p, dir.subarray(x, x + extraLength)),
            method: dir.readUInt16LE(p + 10),
            crc: dir.readUInt32LE(p + 16),
          });
        }
        p = next;
      }
    } catch (e) {
      this.close();
      throw e;
    }
  }
  get build() {
    const manifest = path.join(this.folder, "build_manifest.id");
    try {
      return JSON.parse(fs.readFileSync(manifest))?.Data?.Version ?? null;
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
