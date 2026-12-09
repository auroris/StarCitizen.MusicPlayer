import type { NameFilter } from "./name-test.ts";
type Tables = NonNullable<NameFilter["bytes"]>["tables"];
interface WalkExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  narrow_rows(): number;
  heap(): number;
  walk(...args: number[]): void;
}

import wasm from "./directory-walk-wasm.ts";
import { endingOf } from "./numbered-names.ts";

// Going through an archive's central directory in WebAssembly
// (directory-walk.c): every record checked as a record and its name tested
// with a name-test.ts byte test, in the module, a piece at a time.
//
//   const walk = directoryWalker(musicPath.bytes, ".wem");
//   const { kept, numbered, failure } = walk(dir);
//
//   kept       the places of the records whose names pass, in the
//              directory's order (every record's, for a test with no tables)
//   numbered   [place, number, place, number, ...] of those among them that
//              numbered-names.ts would keep by number (`ending` given) and
//              whose entries can be read (p4k-entry.ts checkEntryAt), in the
//              directory's order; they are not in `kept`
//   failure    null, or why the walk stopped at a record that is not one or
//              runs past the end ("Invalid central directory entry",
//              "Truncated archive directory"): every record before it is in
//              the lists, for the caller to deal with first
//
// The directory is copied into the module's memory a megabyte at a time
// (ROOM), so the module holds about a megabyte and a half whatever the size
// of the directory. A megabyte is more than any record can be: 46 bytes and
// three lengths of at most 65,535.
const ROOM = 1 << 20,
  CAP = Math.floor(ROOM / 46) + 1;
const ENDED = 0, SHORT = 1, NOT_A_RECORD = 2, LONG = 3;

let module: WebAssembly.Module;
// The test's tables as the module reads them, by test and ending.
const tablesOf = new WeakMap<Tables, Map<string, ReturnType<typeof encode>>>();

function encode(tables: Tables | undefined, ending: string | undefined) {
  // The automaton: a row of 256 steps a state, each the byte offset of the
  // next state's row, or all ones for a word found; in 16 bits where every
  // offset fits them, else 32.
  const states = tables ? tables.step.length / tables.kinds : 0,
    narrow = states * 512 <= 0xffff,
    rows = new (narrow ? Uint16Array : Uint32Array)(states * 256),
    size = narrow ? 512 : 1024;
  if (tables) {
    const { kind, kinds, step, found } = tables;
    for (let state = 0; state < states; state++)
      for (let byte = 0; byte < 256; byte++) {
        const to = step[state * kinds + kind[byte]];
        rows[state * 256 + byte] = to === found ? (narrow ? 0xffff : 0xffffffff) : to * size;
      }
  }
  const word = ({ codes, folds }: {codes: Uint8Array; folds: Uint8Array}) => [codes.length, ...codes, ...folds];
  const endings = Uint8Array.from([tables?.endings.length ?? 0, ...(tables?.endings ?? []).flatMap(word)]);
  return { rows, narrow, endings, ending: Uint8Array.from(ending ? word(endingOf(ending)) : [0]) };
}

// `test` is a name-test.ts byte test, or nothing to keep every record.
export function directoryWalker(test: NameFilter["bytes"], ending?: string) {
  if (typeof WebAssembly !== "object") throw Error("Reading an archive needs WebAssembly, which this player does not have.");
  module ??= new WebAssembly.Module(Uint8Array.from(atob(wasm), (c) => c.charCodeAt(0)));
  const tables = test?.tables;
  let byEnding = tables && tablesOf.get(tables);
  if (tables && !byEnding) tablesOf.set(tables, (byEnding = new Map()));
  let encoded = byEnding?.get(ending ?? "");
  if (!encoded) {
    encoded = encode(tables, tables ? ending : undefined);
    byEnding?.set(ending ?? "", encoded);
  }
  const all = tables ? 0 : 1;

  return (dir: Buffer) => {
    const exports = new WebAssembly.Instance(module, {}).exports as WalkExports;
    // A 16-bit table goes where the module keeps one; a wider one after it.
    const at: Record<string, number> = { rows: encoded.narrow ? exports.narrow_rows() : (exports.heap() + 7) & ~7 };
    at.endings = (encoded.narrow ? exports.heap() : at.rows + encoded.rows.byteLength);
    at.ending = at.endings + encoded.endings.length;
    at.head = (at.ending + encoded.ending.length + 7) & ~7;
    at.window = at.head + 16;
    at.kept = (at.window + ROOM + 7) & ~7;
    at.pairs = at.kept + 4 * CAP;
    const need = at.pairs + 8 * CAP - exports.memory.buffer.byteLength;
    if (need > 0) exports.memory.grow(Math.ceil(need / 65536));
    const bytes = new Uint8Array(exports.memory.buffer),
      words = new Uint32Array(exports.memory.buffer);
    bytes.set(new Uint8Array(encoded.rows.buffer), at.rows);
    bytes.set(encoded.endings, at.endings);
    bytes.set(encoded.ending, at.ending);
    let kept = new Uint32Array(1024), keptCount = 0,
      numbered = new Uint32Array(1024), numberedCount = 0,
      failure = null;
    const room = (list: Uint32Array<ArrayBuffer>, count: number, more: number) => {
      if (count + more <= list.length) return list;
      const grown = new Uint32Array(Math.max(list.length * 2, count + more));
      grown.set(list.subarray(0, count));
      return grown;
    };
    for (let base = 0; base < dir.length; ) {
      const length = Math.min(ROOM, dir.length - base),
        last = base + length === dir.length;
      bytes.set(new Uint8Array(dir.buffer, dir.byteOffset + base, length), at.window);
      exports.walk(at.window, 0, length, base, at.rows, encoded.narrow ? 1 : 0, at.endings, at.ending, all, at.kept, at.pairs, at.head);
      const [why, stop, k, n] = words.subarray(at.head / 4, at.head / 4 + 4);
      kept = room(kept, keptCount, k);
      kept.set(words.subarray(at.kept / 4, at.kept / 4 + k), keptCount);
      keptCount += k;
      numbered = room(numbered, numberedCount, 2 * n);
      numbered.set(words.subarray(at.pairs / 4, at.pairs / 4 + 2 * n), numberedCount);
      numberedCount += 2 * n;
      if (why === NOT_A_RECORD) {
        failure = "Invalid central directory entry";
        break;
      }
      if (why === ENDED) base += length;
      else if ((why === SHORT || why === LONG) && (last || stop === 0)) {
        failure = "Truncated archive directory";
        break;
      } else base += stop;
    }
    return { kept: kept.subarray(0, keptCount), numbered: numbered.subarray(0, numberedCount), failure };
  };
}
