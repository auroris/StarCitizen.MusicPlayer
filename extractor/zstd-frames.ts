export const ZSTD_MAGIC = 0xfd2fb528;

// Length of the consecutive Zstandard frames at the start of bytes, so
// trailing padding can be dropped before decompression.
export function zstdFramesEnd(bytes: Buffer) {
  if (bytes.length < 4 || bytes.readUInt32LE(0) !== ZSTD_MAGIC) throw Error("Invalid Zstandard frame");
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
    bytes.readUInt32LE(end) === ZSTD_MAGIC
  );
  return end;
}
