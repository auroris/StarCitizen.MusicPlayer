// The buffer package makes a latin1 string with a concatenation per byte,
// which the index asks of every game XML file it looks into (discovery.js).
// The bytes are their own code points, so `quickLatin1(Buffer)` has that
// package's Buffer make the string from them thousands at a time instead:
// the same text, in under half the time. Everything else about toString,
// and its bounds, stays the package's.
const CHUNK = 8192;

export function quickLatin1(Buffer) {
  const packaged = Buffer.prototype.toString;
  Buffer.prototype.toString = function toString(encoding, start, end) {
    if (encoding !== "latin1" && encoding !== "binary") return packaged.apply(this, arguments);
    const length = this.length;
    if (start === undefined || start < 0) start = 0;
    if (start > length) return "";
    if (end === undefined || end > length) end = length;
    if (end <= 0) return "";
    end >>>= 0;
    start >>>= 0;
    let text = "";
    for (let at = start; at < end; at += CHUNK)
      text += String.fromCharCode.apply(null,
        new Uint8Array(this.buffer, this.byteOffset + at, Math.min(CHUNK, end - at)));
    return text;
  };
  // Undoes it, for tests.
  return () => {
    Buffer.prototype.toString = packaged;
  };
}
