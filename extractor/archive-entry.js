import { ZSTD_MAGIC, zstdFramesEnd } from "./zstd-frames.js";

export const MAX_BYTES = 512 * 1024 * 1024;

export const musicPath = (name) =>
  /wwise|music|gameaudio|\.ogg|soundbank|jukebox|soundtrack|\.(?:bnk|wem)$/i.test(name);

export function unpackEntry(bytes, entry, decrypt, decompress) {
  if (!Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > MAX_BYTES || bytes.length > MAX_BYTES)
    throw Error("Unsupported archive entry size");
  if (entry.encrypted) bytes = decrypt(bytes);
  if (entry.method === 100) {
    // Encrypted frames can have alignment padding after the compressed data.
    if (entry.encrypted && bytes.length >= 4 && bytes.readUInt32LE() === ZSTD_MAGIC)
      bytes = bytes.subarray(0, zstdFramesEnd(bytes));
    bytes = decompress(bytes, entry.size);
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

export function recordingDescriptor(entry, archiveSize, readAt) {
  const { header, packed, size, method, encrypted } = entry;
  if (header > archiveSize - 30 || packed > MAX_BYTES || size > MAX_BYTES) throw Error("Invalid archive entry bounds");
  const local = readAt(header, 30);
  const signature = local.readUInt32LE();
  if (signature !== 0x04034b50 && signature !== 0x14034b50) throw Error("Invalid local archive header");
  const offset = header + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  if (offset > archiveSize - packed) throw Error("Invalid archive data bounds");
  return {
    offset,
    packed,
    size,
    method,
    encrypted,
  };
}
