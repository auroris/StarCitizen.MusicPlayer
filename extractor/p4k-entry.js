// An archive directory entry's sizes, data offset and encryption flag, from
// its record and extra field. The directory holds over a million entries, so
// the fields are walked in place: nothing is allocated for one but the result.
const u16 = (bytes, at) => bytes[at] | (bytes[at + 1] << 8);
const u32 = (bytes, at) =>
  (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16)) + bytes[at + 3] * 0x1000000;

// Where the last ZIP64 field (id 1) and the last P4K flags field (0x5002) lie
// in the extra field walked last: each one's first byte, -1 when there is
// none, and the byte after its last.
const seen = { zip64: -1, zip64End: -1, flags: -1, flagsEnd: -1 };

// P4K counts the four-byte header in each field length. Standard ZIP
// extra fields count only the payload. False when the fields do not add up.
function walk(bytes, start, end, inclusive) {
  seen.zip64 = seen.flags = -1;
  for (let p = start; p < end; ) {
    if (p + 4 > end) return false;
    const id = u16(bytes, p),
      next = p + u16(bytes, p + 2) + (inclusive ? 0 : 4);
    if (next < p + 4 || next > end) return false;
    if (id === 1) {
      seen.zip64 = p + 4;
      seen.zip64End = next;
    } else if (id === 0x5002) {
      seen.flags = p + 4;
      seen.flagsEnd = next;
    }
    p = next;
  }
  return true;
}

// A record's 32-bit value at `at`, or, when that says it overflowed, the next
// 64-bit one of the ZIP64 field.
function value(directory, at, bytes) {
  const small = directory.readUInt32LE(at);
  if (small !== 0xffffffff) return small;
  const from = seen.zip64;
  if (from < 0 || from + 8 > seen.zip64End) throw Error("Incomplete ZIP64 field");
  const high = u32(bytes, from + 4);
  // Beyond 2^53 a number no longer names one byte.
  if (high > 0x1fffff) throw Error("Unsupported ZIP64 value");
  seen.zip64 = from + 8;
  return high * 0x100000000 + u32(bytes, from);
}

// What the record read last says of its entry.
const read = { size: 0, packed: 0, header: 0, encrypted: false };

// Reads the record that starts at `p` of `directory`, its extra field being
// bytes [start, end) of `bytes`, into `read`; fails where the record does.
function readRecord(directory, p, bytes, start, end) {
  if (!(walk(bytes, start, end, true) && seen.flags >= 0) && !walk(bytes, start, end, false))
    throw Error("Invalid ZIP extra fields");
  const flags = seen.flags;
  if (flags >= 0 && seen.flagsEnd === flags) throw Error("Incomplete P4K encryption field");
  read.size = value(directory, p + 24, bytes);
  read.packed = value(directory, p + 20, bytes);
  read.header = value(directory, p + 42, bytes);
  read.encrypted = flags >= 0 && bytes[flags] !== 0;
}

// The entry whose record starts at `p` of `directory`, its extra field being
// bytes [start, end) of `bytes`.
export function entryMetadataAt(directory, p, bytes, start, end) {
  readRecord(directory, p, bytes, start, end);
  return { size: read.size, packed: read.packed, header: read.header, encrypted: read.encrypted };
}

// Fails as entryMetadataAt would of the same record, and makes nothing: for a
// record whose entry is only made if it is ever asked for
// (numbered-names.js), so that a directory with a record that cannot be read
// still fails when it is opened.
export const checkEntryAt = readRecord;

export const entryMetadata = (directory, p, extra) =>
  entryMetadataAt(directory, p, extra, 0, extra.length);

// The entry of the record at `p` of `directory` as a view: a plain object
// whose fields (size, packed, header, encrypted, method, crc, in that order)
// are read from the record when first asked for, and kept. The record's
// extra field is walked once, when one of the first four is asked for.
// Whoever makes a view checks the record first (checkEntryAt), so that a
// record that cannot be read fails when the directory is read, as it always
// has, and a view never fails. It spreads, compares and serialises as the
// object entryMetadataAt and the directory's reader made before.
const ACROSS = ["size", "packed", "header", "encrypted"];
export function entryView(directory, p) {
  const view = {};
  const keep = (key, value) =>
    Object.defineProperty(view, key, { value, enumerable: true, writable: true, configurable: true });
  function hydrate() {
    const x = p + 46 + directory.readUInt16LE(p + 28);
    readRecord(directory, p, directory, x, x + directory.readUInt16LE(p + 30));
    for (const key of ACROSS) keep(key, read[key]);
  }
  const field = (key, make) => Object.defineProperty(view, key, {
    enumerable: true,
    configurable: true,
    get: () => (make(), view[key]),
    set: (value) => (make(), (view[key] = value)),
  });
  for (const key of ACROSS) field(key, hydrate);
  field("method", () => keep("method", directory.readUInt16LE(p + 10)));
  field("crc", () => keep("crc", directory.readUInt32LE(p + 16)));
  return view;
}
