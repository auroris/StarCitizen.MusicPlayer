// The buffer package makes a latin1 string with a concatenation per byte,
// which the index asks of every game XML file it looks into (discovery.js).
// `quickLatin1(Buffer)` has that package's Buffer make the string with the
// browser's own windows-1252 decoder instead, which is native and an order
// of magnitude quicker. Everything else about toString, and its bounds,
// stays the package's.
//
// windows-1252 is Latin-1 except for bytes 0x80-0x9F, 27 of which it turns
// into other characters (the euro sign, curly quotes and so on), every one
// above U+00FF. So a string with nothing above U+00FF is already exactly
// Latin-1, and one regular expression says so; where something is, those
// characters are mapped back to their bytes. The table for that is read
// from the decoder itself, once, and the decoder is used only if it keeps
// to that shape: every other byte its own character, and the rest distinct
// characters above U+00FF. Where it does not, or there is no decoder, the
// string is made from the bytes' code points, thousands at a time.
const CHUNK = 8192;

const unlatin = /[^\0-\xff]/g;

function windows1252() {
  let decoder;
  try {
    decoder = new TextDecoder("windows-1252");
  } catch {
    return null;
  }
  const back = new Map(),
    all = decoder.decode(Uint8Array.from({ length: 256 }, (_, i) => i));
  if (all.length !== 256) return null;
  for (let byte = 0; byte < 256; byte++) {
    const char = all[byte];
    if (char.charCodeAt(0) === byte) continue;
    if (char.charCodeAt(0) <= 0xff || back.has(char)) return null;
    back.set(char, String.fromCharCode(byte));
  }
  return { decoder, back };
}

function fromCodes(bytes) {
  let text = "";
  for (let at = 0; at < bytes.length; at += CHUNK)
    text += String.fromCharCode.apply(null, bytes.subarray(at, Math.min(at + CHUNK, bytes.length)));
  return text;
}

// The Latin-1 string of `bytes`, a Uint8Array. Exported for tests, which
// also pass a decoder of their own to try the fallback.
export function latin1(bytes, decoding = native) {
  if (!decoding) return fromCodes(bytes);
  const text = decoding.decoder.decode(bytes);
  unlatin.lastIndex = 0;
  if (!unlatin.test(text)) return text;
  return text.replace(unlatin, (char) => decoding.back.get(char));
}

const native = windows1252();
export { windows1252 };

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
    if (end <= start) return "";
    return latin1(new Uint8Array(this.buffer, this.byteOffset + start, end - start));
  };
  // Undoes it, for tests.
  return () => {
    Buffer.prototype.toString = packaged;
  };
}
