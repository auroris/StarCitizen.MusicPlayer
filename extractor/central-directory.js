import { entryMetadataAt } from "./p4k-entry.js";

// Archive names become output paths, so nothing may escape the destination.
// A "." or ".." part either opens the name or follows a slash, so only a name
// with one of those is taken apart.
export const unsafeArchivePath = (name) =>
  name.startsWith("/") ||
  name.includes(":") ||
  ((name.startsWith(".") || name.includes("/.")) &&
    name.split("/").some((v) => v === ".." || v === "."));

// A record's name: UTF-8, its backslashes made slashes. Nearly every name is
// ASCII, and making the string from the bytes, eight at a time with the
// slashes changed on the way, is twice as fast in a browser (where Buffer
// decodes in script) as decoding and then replacing, and no slower under
// Node. Any other name is decoded the usual way.
function entryName(dir, start, end) {
  let name = "",
    i = start;
  for (; i + 8 <= end; i += 8) {
    const a = dir[i], b = dir[i + 1], c = dir[i + 2], d = dir[i + 3],
      e = dir[i + 4], f = dir[i + 5], g = dir[i + 6], h = dir[i + 7];
    if ((a | b | c | d | e | f | g | h) & 0x80) return dir.toString("utf8", start, end).replaceAll("\\", "/");
    name += String.fromCharCode(
      a === 92 ? 47 : a, b === 92 ? 47 : b, c === 92 ? 47 : c, d === 92 ? 47 : d,
      e === 92 ? 47 : e, f === 92 ? 47 : f, g === 92 ? 47 : g, h === 92 ? 47 : h,
    );
  }
  for (; i < end; i++) {
    const a = dir[i];
    if (a & 0x80) return dir.toString("utf8", start, end).replaceAll("\\", "/");
    name += String.fromCharCode(a === 92 ? 47 : a);
  }
  return name;
}

// Parses central directory records into a name -> entry map. Backslashes are
// normalized to "/", folders are skipped and only names passing filter are kept.
//
// A filter may carry `bytes(dir, start, end)`: whether the name in those
// bytes of the directory could be one it keeps (name-test.js makes filters
// that do). A name it turns away is passed over as bytes, never made into a
// string, which is most of what a game's directory holds. The filter itself
// still has the last word on every name that gets through.
export function parseCentralDirectory(dir, filter = () => true) {
  const files = new Map(),
    possible = filter.bytes;
  for (let p = 0; p < dir.length; ) {
    if (p + 46 > dir.length) throw Error("Truncated archive directory");
    if (dir.readUInt32LE(p) !== 0x02014b50)
      throw Error("Invalid central directory entry");
    const nameLength = dir.readUInt16LE(p + 28),
      extraLength = dir.readUInt16LE(p + 30);
    const x = p + 46 + nameLength,
      next = x + extraLength + dir.readUInt16LE(p + 32);
    if (next > dir.length) throw Error("Truncated archive directory");
    if (possible && !possible(dir, p + 46, x)) {
      p = next;
      continue;
    }
    const name = entryName(dir, p + 46, x);
    if (filter(name) && !name.endsWith("/")) {
      if (unsafeArchivePath(name)) throw Error("Invalid archive path");
      const entry = entryMetadataAt(dir, p, dir, x, x + extraLength);
      entry.method = dir.readUInt16LE(p + 10);
      entry.crc = dir.readUInt32LE(p + 16);
      files.set(name, entry);
    }
    p = next;
  }
  return files;
}
