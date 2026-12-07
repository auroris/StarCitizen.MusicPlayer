// P4K counts the four-byte header in each field length. Standard ZIP
// extra fields count only the payload.
function fields(bytes, inclusive) {
  const result = new Map();
  for (let p = 0; p < bytes.length; ) {
    if (p + 4 > bytes.length) return null;
    const id = bytes.readUInt16LE(p);
    const end = p + bytes.readUInt16LE(p + 2) + (inclusive ? 0 : 4);
    if (end < p + 4 || end > bytes.length) return null;
    result.set(id, bytes.subarray(p + 4, end));
    p = end;
  }
  return result;
}
export function entryMetadata(directory, p, extra) {
  const cig = fields(extra, true);
  const tags = cig?.has(0x5002) ? cig : fields(extra, false);
  if (!tags) throw Error("Invalid ZIP extra fields");
  const zip64 = tags.get(1);
  let pos = 0;
  function value(offset) {
    const small = directory.readUInt32LE(p + offset);
    if (small !== 0xffffffff) return small;
    if (!zip64 || pos + 8 > zip64.length) throw Error("Incomplete ZIP64 field");
    const large = Number(zip64.readBigUInt64LE(pos));
    if (!Number.isSafeInteger(large)) throw Error("Unsupported ZIP64 value");
    pos += 8;
    return large;
  }
  const flags = tags.get(0x5002);
  if (flags && !flags.length) throw Error("Incomplete P4K encryption field");
  return {
    size: value(24),
    packed: value(20),
    header: value(42),
    encrypted: !!flags?.[0],
  };
}
