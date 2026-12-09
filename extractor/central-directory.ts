import type { NameFilter } from "./name-test.ts";
import type { DirectoryEntry } from "./p4k-entry.ts";

export interface EntryMap extends Iterable<[string, DirectoryEntry]> {
  size: number;
  has(name: string): boolean;
  get(name: string): DirectoryEntry | undefined;
  keys(): IterableIterator<string>;
  entries(): IterableIterator<[string, DirectoryEntry]>;
  values(): IterableIterator<DirectoryEntry>;
  named?: EntryMap;
  numbered?: { size: number; names(stem: string): string[] };
}

import { checkEntryAt, entryView } from "./p4k-entry.ts";
import { numberedNames } from "./numbered-names.ts";
import { directoryWalker } from "./directory-walk.ts";

// Archive names become output paths, so nothing may escape the destination.
// A "." or ".." part either opens the name or follows a slash, so only a name
// with one of those is taken apart.
export const unsafeArchivePath = (name: string) =>
  name.startsWith("/") ||
  name.includes(":") ||
  ((name.startsWith(".") || name.includes("/.")) &&
    name.split("/").some((v) => v === ".." || v === "."));

// A record's name: UTF-8, its backslashes made slashes. Nearly every name is
// ASCII, and making the string from the bytes, eight at a time with the
// slashes changed on the way, is twice as fast in a browser (where Buffer
// decodes in script) as decoding and then replacing, and no slower under
// Node. Any other name is decoded the usual way.
function entryName(dir: Buffer, start: number, end: number) {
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
const nameEnd = (dir: Buffer, p: number) => p + 46 + dir.readUInt16LE(p + 28);

// The names kept, read as a Map of name -> entry, holding only where each
// name's record is: an entry is made when one is asked for (`viewAt`), and
// is the same object however often it is asked for.
class PlacedEntries {
  #places;
  #viewAt;
  constructor(places: Map<string, number>, viewAt: (place: number) => DirectoryEntry) {
    this.#places = places;
    this.#viewAt = viewAt;
  }
  get size() {
    return this.#places.size;
  }
  has(name: string) {
    return this.#places.has(name);
  }
  get(name: string) {
    const p = this.#places.get(name);
    return p === undefined ? undefined : this.#viewAt(p);
  }
  keys() {
    return this.#places.keys();
  }
  *values() {
    for (const p of this.#places.values()) yield this.#viewAt(p);
  }
  *entries(): Generator<[string, DirectoryEntry]> {
    for (const [name, p] of this.#places) yield [name, this.#viewAt(p)];
  }
  [Symbol.iterator]() {
    return this.entries();
  }
  forEach(each: (entry: DirectoryEntry, name: string, files: EntryMap) => void, self?: unknown) {
    for (const [name, entry] of this.entries()) each.call(self, entry, name, this);
  }
}

// Reads an archive's central directory as a Map of name -> entry (one that
// gets, has, size, keys, values, entries and loops as a Map does, its entries
// made when asked for). Backslashes in names become "/", folders are left
// out, and only names `filter` passes are kept.
//
// The records are walked and checked in WebAssembly (directory-walk.c, by
// way of directory-walk.ts). A filter may carry a name-test.ts byte test
// (`filter.bytes`, with its tables): the walk then runs it, and a name it
// turns away is passed over as bytes, never made into a string, which is most
// of what a game's directory holds. The filter itself still has the last word
// on every name that gets through. Without a byte test, every record comes
// back, and the filter decides on each.
//
// `numbered` (".wem", say) goes a step further for the names the byte test
// keeps that are a number and that ending: the walk tells those apart, and
// they are not made at all, only noted by their number (numbered-names.ts),
// a name and an entry being made of one when it is asked for. What is
// answered then reads as the Map does, and says the same; it holds on to
// `dir` to do so. The filter is not asked about such a name, so its byte
// test must say exactly what the filter would, as name-test.ts's does; under
// a filter with no byte test nothing is kept by number. Nor is anything in a
// directory of more than four gigabytes, where a record's place would not
// fit the 32 bits it is kept in.
export function parseCentralDirectory(dir: Buffer, filter: NameFilter = () => true, { numbered }: { numbered?: string } = {}): EntryMap {
  // Each record's entry, made when it is first asked for (p4k-entry.ts
  // entryView), one for each record.
  const views = new Map<number, DirectoryEntry>();
  const viewAt = (p: number) => {
    let view = views.get(p);
    if (!view) views.set(p, (view = entryView(dir, p)));
    return view;
  };
  // Where each name kept is, by name.
  const placed = new Map(),
    files = new PlacedEntries(placed, viewAt),
    possible = filter.bytes,
    aside = numbered && possible && dir.length <= 2 ** 32
      ? numberedNames(dir, numbered, {
          nameAt: (p) => entryName(dir, p + 46, nameEnd(dir, p)),
          entryAt: viewAt,
        })
      : null,
    // Where each name of `files` was first met, for the order of the whole.
    places: number[] = [];
  // A record whose name the byte test lets through, or every record where
  // there is none. Its place and lengths are already checked.
  function record(p: number) {
    const x = nameEnd(dir, p);
    const name = entryName(dir, p + 46, x);
    if (filter(name) && !name.endsWith("/")) {
      if (unsafeArchivePath(name)) throw Error("Invalid archive path");
      // Checked now, so that a record that cannot be read fails here; its
      // entry is made when asked for.
      checkEntryAt(dir, p, dir, x, x + dir.readUInt16LE(p + 30));
      if (aside && !placed.has(name)) places.push(p);
      placed.set(name, p);
    }
  }
  // The records are walked and checked, and the byte test of a name-test.ts
  // filter run, in WebAssembly (directory-walk.ts), which also tells the
  // numbered ones whose entries can be read from the rest. With no byte test
  // every record is handed back. Those it hands back are dealt with before
  // a broken record it stopped at fails the whole.
  // In the directory's order, as the numbered names are kept in it: each run
  // of numbered records before the next kept one is noted at once.
  const { kept, numbered: pairs, failure } = directoryWalker(possible, aside ? numbered : undefined)(dir);
  for (let i = 0, j = 0; i < kept.length || j < pairs.length; ) {
    if (j < pairs.length && (i === kept.length || pairs[j] < kept[i])) {
      let end = j + 2;
      while (end < pairs.length && (i === kept.length || pairs[end] < kept[i])) end += 2;
      aside!.addAll(pairs.subarray(j, end));
      j = end;
    } else record(kept[i++]);
  }
  if (failure) throw Error(failure);
  return aside ? aside.entries(files, places) : files;
}
