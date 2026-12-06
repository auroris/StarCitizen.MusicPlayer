import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";

export const musicPath = (name) =>
  /wwise|music|gameaudio|\.ogg|soundbank|jukebox|soundtrack/i.test(name);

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

export function unpack(bytes, entry) {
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
    if (entry.encrypted && bytes.readUInt32LE() === 0xfd2fb528) {
      let end = 0;
      do {
        const descriptor = bytes[end + 4],
          single = Boolean(descriptor & 32);
        end +=
          5 +
          (single ? 0 : 1) +
          [0, 1, 2, 4][descriptor & 3] +
          [single ? 1 : 0, 2, 4, 8][descriptor >>> 6];
        let block;
        do {
          block = bytes.readUIntLE(end, 3);
          end += 3 + (((block >>> 1) & 3) === 1 ? 1 : block >>> 3);
        } while (!(block & 1));
        if (descriptor & 4) end += 4;
        if (end > bytes.length) throw Error("Truncated Zstandard frame");
      } while (
        end + 4 <= bytes.length &&
        bytes.readUInt32LE(end) === 0xfd2fb528
      );
      bytes = bytes.subarray(0, end);
    }
    bytes = zlib.zstdDecompressSync(bytes);
  } else if (entry.method !== 0)
    throw Error("Unsupported archive compression " + entry.method);
  if (bytes.length < entry.size) throw Error("Incomplete archive entry");
  return entry.start === undefined
    ? bytes.subarray(0, entry.size)
    : bytes.subarray(entry.start, entry.start + entry.length);
}

export class Archive {
  constructor(folder, filter = () => true) {
    this.folder = folder;
    this.fd = fs.openSync(path.join(folder, "Data.p4k"), "r");
    try {
      const size = fs.fstatSync(this.fd).size;
      const tail = readAt(
        this.fd,
        Math.max(0, size - 65664),
        Math.min(size, 65664),
      );
      const end = tail.lastIndexOf(Buffer.from([80, 75, 5, 6]));
      if (end < 20 || tail.readUInt32LE(end - 20) !== 0x07064b50)
        throw Error("Missing ZIP64 directory");
      const header = readAt(
        this.fd,
        Number(tail.readBigUInt64LE(end - 12)),
        56,
      );
      if (header.readUInt32LE() !== 0x06064b50)
        throw Error("Invalid ZIP64 directory");
      const dir = readAt(
        this.fd,
        Number(header.readBigUInt64LE(48)),
        Number(header.readBigUInt64LE(40)),
      );
      this.files = new Map();
      for (let p = 0; p < dir.length; ) {
        if (dir.readUInt32LE(p) !== 0x02014b50)
          throw Error("Invalid central directory entry");
        const nameLength = dir.readUInt16LE(p + 28),
          extraLength = dir.readUInt16LE(p + 30);
        const x = p + 46 + nameLength,
          next = x + extraLength + dir.readUInt16LE(p + 32);
        const name = dir.toString("utf8", p + 46, x).replaceAll("\\", "/");
        if (filter(name) && !name.endsWith("/")) {
          if (
            name.startsWith("/") ||
            name.includes(":") ||
            name.split("/").some((v) => v === ".." || v === ".")
          )
            throw Error("Invalid archive path");
          if (extraLength < 169)
            throw Error("Invalid archive metadata for " + name);
          this.files.set(name, {
            size: Number(dir.readBigUInt64LE(x + 4)),
            packed: Number(dir.readBigUInt64LE(x + 12)),
            header: Number(dir.readBigUInt64LE(x + 20)),
            method: dir.readUInt16LE(p + 10),
            encrypted: !!dir[x + 168],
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
    return fs.existsSync(manifest)
      ? JSON.parse(fs.readFileSync(manifest)).Data.Version
      : null;
  }
  descriptor(name) {
    const { header, packed, size, method, encrypted } = this.files.get(name);
    const local = readAt(this.fd, header, 30);
    return {
      offset: header + 30 + local.readUInt16LE(26) + local.readUInt16LE(28),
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
    fs.closeSync(this.fd);
  }
}
