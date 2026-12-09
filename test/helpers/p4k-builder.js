// A made-up Data.p4k: local headers and data, a central directory with P4K's
// own extra fields, then the ZIP64 records and the end record, laid out as
// extractor/zip64-directory.cjs, central-directory.js and archive-entry.js
// read them.
import zlib from "node:zlib";
import { createCipheriv } from "node:crypto";
import { ENTRY_KEY } from "../../extractor/archive-entry.js";

const KEY = Buffer.from(ENTRY_KEY, "hex");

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

// The third extra field every entry has, `spare` bytes of nothing: the same
// bytes for every entry, so made once for each length asked for.
const spares = new Map();
function spareField(spare) {
  if (!spares.has(spare)) spares.set(spare, field(0x5003, Buffer.alloc(spare)));
  return spares.get(spare);
}

// An entry's record in the central directory. `name` is the name as the
// archive writes it: bytes, or a string, whose slashes become backslashes as
// the game's are. Sizes and the local header's offset go in the ZIP64 field,
// where the game's archive has them. `spare` is how long the third field is:
// 20 bytes unless asked, 136 in the game's archive, where it makes a record
// some 220 bytes longer than its name.
export function directoryRecord({ name, method = 0, size, packed = size, header = 0, encrypted = false }, { spare = 20 } = {}) {
  const nameBytes = Buffer.isBuffer(name) ? name : Buffer.from(name.replaceAll("/", "\\"));
  const sizes = Buffer.alloc(24);
  sizes.writeBigUInt64LE(BigInt(size), 0);
  sizes.writeBigUInt64LE(BigInt(packed), 8);
  sizes.writeBigUInt64LE(BigInt(header), 16);
  const extra = Buffer.concat([field(1, sizes), field(0x5002, Buffer.from([encrypted ? 1 : 0, 0])), spareField(spare)]);
  const record = Buffer.alloc(46);
  record.writeUInt32LE(0x02014b50);
  record.writeUInt16LE(method, 10);
  record.writeUInt32LE(0xffffffff, 20);
  record.writeUInt32LE(0xffffffff, 24);
  record.writeUInt16LE(nameBytes.length, 28);
  record.writeUInt16LE(extra.length, 30);
  record.writeUInt32LE(0xffffffff, 42);
  return Buffer.concat([record, nameBytes, extra]);
}

// files: [{ name, data, zstd, encrypted, room }], or anything that gives them
// one after another. `zstd` compresses the data (method 100), `encrypted`
// encrypts what is stored, and `room` is the length of the local header's
// extra field: the game's archive pads it so that data stored as it is starts
// on a 4096-byte boundary. Names are written with backslashes, as the game's
// are. `spare` is as directoryRecord has it.
//
// p4kPieces gives the archive's bytes a piece at a time, in order, for an
// archive too large to hold whole (test/perf/make-archive.js writes one to
// disk so); p4k answers all of them at once.
export function* p4kPieces(files, { spare = 20 } = {}) {
  const records = [];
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
    records.push(directoryRecord({ name: nameBytes, method, size: data.length, packed: stored.length, header: at, encrypted }, { spare }));
    yield local;
    yield nameBytes;
    yield Buffer.alloc(room);
    yield stored;
    at += 30 + nameBytes.length + room + stored.length;
  }
  let length = 0;
  for (const record of records) {
    length += record.length;
    yield record;
  }
  const zip64 = Buffer.alloc(56),
    locator = Buffer.alloc(20),
    end = Buffer.alloc(22);
  zip64.writeUInt32LE(0x06064b50);
  zip64.writeBigUInt64LE(BigInt(records.length), 32);
  zip64.writeBigUInt64LE(BigInt(length), 40);
  zip64.writeBigUInt64LE(BigInt(at), 48);
  locator.writeUInt32LE(0x07064b50);
  locator.writeBigUInt64LE(BigInt(at + length), 8);
  end.writeUInt32LE(0x06054b50);
  yield zip64;
  yield locator;
  yield end;
}

export function p4k(files, options) {
  return Buffer.concat([...p4kPieces(files, options)]);
}
