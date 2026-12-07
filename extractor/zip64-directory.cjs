const ZIP64_HEADER_SIZE = 56;
const ZIP_TAIL_SIZE = 65536 + 128;
const endSignature = Buffer.from([0x50, 0x4b, 0x05, 0x06]);

function zip64HeaderOffset(tail, archiveSize) {
  const end = tail.lastIndexOf(endSignature);
  if (end < 20 || tail.readUInt32LE(end - 20) !== 0x07064b50)
    throw Error("Missing ZIP64 directory");
  const offset = Number(tail.readBigUInt64LE(end - 12));
  if (!Number.isSafeInteger(offset) || offset > archiveSize - ZIP64_HEADER_SIZE)
    throw Error("Invalid ZIP64 directory bounds");
  return offset;
}

function directoryBounds(header, archiveSize) {
  if (header.length < ZIP64_HEADER_SIZE || header.readUInt32LE() !== 0x06064b50)
    throw Error("Invalid ZIP64 directory");
  const length = Number(header.readBigUInt64LE(40));
  const start = Number(header.readBigUInt64LE(48));
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) || start > archiveSize - length)
    throw Error("Invalid archive directory bounds");
  return { start, length };
}

module.exports = { ZIP64_HEADER_SIZE, ZIP_TAIL_SIZE, zip64HeaderOffset, directoryBounds };
