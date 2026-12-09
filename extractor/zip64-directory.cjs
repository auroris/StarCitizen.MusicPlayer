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

const then = (value, next) => (typeof value?.then === "function" ? value.then(next) : next(value));

// Tail -> ZIP64 locator -> header -> directory bounds (readTail, below, says
// the same and keeps the tail). read(offset, length)
// may return bytes or a promise of bytes; the result follows suit.
function locateDirectory(archiveSize, read) {
  const tailSize = Math.min(archiveSize, ZIP_TAIL_SIZE);
  return then(read(archiveSize - tailSize, tailSize), (tail) =>
    then(read(zip64HeaderOffset(tail, archiveSize), ZIP64_HEADER_SIZE), (header) =>
      directoryBounds(header, archiveSize)));
}

// The archive's tail, read once, and what it says: its bytes (`tail`, the
// last ZIP_TAIL_SIZE of the archive or all of a smaller one), whose SHA-256
// with the archive's size is the archive's identity (index layout 9), and
// where its directory lies ({ start, length }). The ZIP64 end record is read
// from the tail when it lies there, as in the game's archives, else on its
// own. read(offset, length) may return bytes or a promise of bytes; the
// result follows suit.
function readTail(archiveSize, read) {
  const tailSize = Math.min(archiveSize, ZIP_TAIL_SIZE);
  const from = archiveSize - tailSize;
  return then(read(from, tailSize), (tail) => {
    const at = zip64HeaderOffset(tail, archiveSize);
    const header = at >= from && at + ZIP64_HEADER_SIZE <= archiveSize ? tail.subarray(at - from, at - from + ZIP64_HEADER_SIZE) : null;
    return then(header ?? read(at, ZIP64_HEADER_SIZE), (bytes) => ({ tail, ...directoryBounds(bytes, archiveSize) }));
  });
}

module.exports = { ZIP64_HEADER_SIZE, ZIP_TAIL_SIZE, zip64HeaderOffset, directoryBounds, locateDirectory, readTail };
