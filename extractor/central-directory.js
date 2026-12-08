import { checkEntryAt, entryMetadataAt } from "./p4k-entry.js";
import { numberedNames } from "./numbered-names.js";
import { directoryScan } from "./directory-scan.js";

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

// Where the name of the record at `p` ends, and its extra field begins.
const nameEnd = (dir, p) => p + 46 + dir.readUInt16LE(p + 28);

// The entry of the record at `p`, whose name ends at `x`.
function entryAt(dir, p, x = nameEnd(dir, p)) {
  const entry = entryMetadataAt(dir, p, dir, x, x + dir.readUInt16LE(p + 30));
  entry.method = dir.readUInt16LE(p + 10);
  entry.crc = dir.readUInt32LE(p + 16);
  return entry;
}

// Parses central directory records into a name -> entry map. Backslashes are
// normalized to "/", folders are skipped and only names passing filter are kept.
//
// A filter may carry `bytes(dir, start, end)`: whether the name in those
// bytes of the directory could be one it keeps (name-test.js makes filters
// that do). A name it turns away is passed over as bytes, never made into a
// string, which is most of what a game's directory holds. The filter itself
// still has the last word on every name that gets through.
//
// `numbered` (".wem", say) goes a step further for the names the byte test
// keeps that are a number and that ending: those are not made at all. Their
// records are only checked, and each is noted by its number
// (numbered-names.js), a name and an entry being made of it when it is asked
// for. What is answered then reads as the Map does, and says the same; it
// holds on to `dir` to do so. The filter is not asked about such a name, so
// its byte test must say exactly what the filter would, as name-test.js's
// does; under a filter with no byte test nothing is kept by number. Nor is
// it in a directory of more than four gigabytes, where a record's place
// would not fit the 32 bits it is kept in.
export function parseCentralDirectory(dir, filter = () => true, { numbered } = {}) {
  const files = new Map(),
    possible = filter.bytes,
    aside = numbered && possible && dir.length <= 2 ** 32
      ? numberedNames(dir, numbered, {
          nameAt: (p) => entryName(dir, p + 46, nameEnd(dir, p)),
          entryAt: (p) => entryAt(dir, p),
        })
      : null,
    // Where each name of `files` was first met, for the order of the whole.
    places = [];
  // A record whose name the byte test lets through, or every record where
  // there is none. Its place and lengths are already checked.
  function record(p) {
    const x = nameEnd(dir, p);
    if (aside && aside.take(p, p + 46, x)) {
      checkEntryAt(dir, p, dir, x, x + dir.readUInt16LE(p + 30));
      return;
    }
    const name = entryName(dir, p + 46, x);
    if (filter(name) && !name.endsWith("/")) {
      if (unsafeArchivePath(name)) throw Error("Invalid archive path");
      if (aside && !files.has(name)) places.push(p);
      files.set(name, entryAt(dir, p, x));
    }
  }
  // The byte test of a name-test.js filter runs in WebAssembly where it can
  // (directory-scan.js), which walks and checks the records as below, and
  // tells the numbered ones whose entries can be read from the rest.
  const scan = directoryScan(possible, aside ? numbered : undefined);
  if (scan) scan(dir, record, (p, number) => aside.add(p, number));
  else
    for (let p = 0; p < dir.length; ) {
      if (p + 46 > dir.length) throw Error("Truncated archive directory");
      if (dir.readUInt32LE(p) !== 0x02014b50)
        throw Error("Invalid central directory entry");
      const x = p + 46 + dir.readUInt16LE(p + 28),
        next = x + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
      if (next > dir.length) throw Error("Truncated archive directory");
      if (!possible || possible(dir, p + 46, x)) record(p);
      p = next;
    }
  return aside ? aside.entries(files, places) : files;
}
