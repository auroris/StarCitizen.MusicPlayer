// A made-up Data.p4k: local headers and data, a central directory with P4K's
// own extra fields, then the ZIP64 records and the end record, laid out as
// extractor/zip64-directory.cjs, central-directory.js and archive-entry.js
// read them.
import zlib from "node:zlib";
import { createCipheriv } from "node:crypto";

const KEY = Buffer.from("5e7a2002302eeb1a3bb617c30fde1e47", "hex");

// AES-128-CBC without padding of its own: zeros fill the last block, as the
// archive's encrypted entries have alignment padding after their data.
export function encrypt(plain) {
  const padded = Buffer.alloc(Math.ceil(plain.length / 16) * 16);
  plain.copy(padded);
  const cipher = createCipheriv("aes-128-cbc", KEY, Buffer.alloc(16));
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(padded), cipher.final()]);
}

// A P4K extra field: its length counts its own four-byte header.
function field(id, data) {
  const head = Buffer.alloc(4);
  head.writeUInt16LE(id);
  head.writeUInt16LE(data.length + 4, 2);
  return Buffer.concat([head, data]);
}

// files: [{ name, data, zstd, encrypted, room }]. `zstd` compresses the data
// (method 100), `encrypted` encrypts what is stored, and `room` is the length
// of the local header's extra field: the game's archive pads it so that data
// stored as it is starts on a 4096-byte boundary. Names are written with
// backslashes, as the game's are. Answers the archive's bytes.
export function p4k(files) {
  const parts = [],
    records = [];
  let at = 0;
  for (const { name, data, zstd = false, encrypted = false, room = 0 } of files) {
    let stored = zstd ? zlib.zstdCompressSync(data) : data;
    if (encrypted) stored = encrypt(stored);
    const nameBytes = Buffer.from(name.replaceAll("/", "\\")),
      method = zstd ? 100 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x14034b50);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(room, 28);
    parts.push(local, nameBytes, Buffer.alloc(room), stored);
    const sizes = Buffer.alloc(24);
    sizes.writeBigUInt64LE(BigInt(data.length), 0);
    sizes.writeBigUInt64LE(BigInt(stored.length), 8);
    sizes.writeBigUInt64LE(BigInt(at), 16);
    const extra = Buffer.concat([
      field(1, sizes),
      field(0x5002, Buffer.from([encrypted ? 1 : 0, 0])),
      field(0x5003, Buffer.alloc(20)),
    ]);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50);
    record.writeUInt16LE(method, 10);
    record.writeUInt32LE(0xffffffff, 20);
    record.writeUInt32LE(0xffffffff, 24);
    record.writeUInt16LE(nameBytes.length, 28);
    record.writeUInt16LE(extra.length, 30);
    record.writeUInt32LE(0xffffffff, 42);
    records.push(record, nameBytes, extra);
    at += 30 + nameBytes.length + room + stored.length;
  }
  const directory = Buffer.concat(records);
  const zip64 = Buffer.alloc(56),
    locator = Buffer.alloc(20),
    end = Buffer.alloc(22);
  zip64.writeUInt32LE(0x06064b50);
  zip64.writeBigUInt64LE(BigInt(directory.length), 40);
  zip64.writeBigUInt64LE(BigInt(at), 48);
  locator.writeUInt32LE(0x07064b50);
  locator.writeBigUInt64LE(BigInt(at + directory.length), 8);
  end.writeUInt32LE(0x06054b50);
  return Buffer.concat([...parts, directory, zip64, locator, end]);
}
