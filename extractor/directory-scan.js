// Going through an archive's directory and testing every name, in
// WebAssembly: what most of reading the game's directory costs, and two to
// three times as fast as the same in script.
//
//   const scan = directoryScan(musicPath.bytes);   // null if it cannot be had
//   scan(dir, (p) => ...)                          // each record whose name passes
//
// `test` is a byte test made by name-test.js, whose tables the function here
// runs: a name passes when one of the test's words is anywhere in it, or it
// ends in one of its endings, exactly as `test(dir, start, end)` would say.
// `keep(p)` is called with where each record whose name passes begins, in
// the directory's order. The records are checked as central-directory.js
// checks them on its way through, with the same messages: a record that
// begins past the end, or is not one, or runs past the end, throws, once
// every record before it has been passed to `keep`.
//
// The directory is copied into the module's memory a megabyte at a time
// (ROOM), so the memory it takes is about two megabytes whatever the size of
// the directory, and is let go with the scan. A megabyte is more than any
// record can be: 46 bytes and three lengths of at most 65,535.
//
// null when there is no WebAssembly, when `test` has no tables, or when its
// automaton is too large for the 16-bit steps kept here; the caller then
// goes through the directory in script.
import {
  ADD, ABOVE, BELOW, BLOCK, BRANCH, BRANCH_IF, END, EQ, LOOP, NE, NOT_BELOW, OR, SHL, SUB,
  get, half, number, one, set, store, tee, wasmModule, word,
} from "./wasm-module.js";

// Where things are in the module's memory.
const STATUS = 0, // why the last scan stopped (below)
  STOP = 4, // where it stopped: the record it did not finish, or the end
  STEP = 16, // the automaton's steps, 16 bits each, a row of 256 a state
  WINDOW = 65536, // a piece of the directory
  ROOM = 1 << 20, // as much of it as is there at a time
  OUT = WINDOW + ROOM, // where each kept record of the piece begins
  PAGES = Math.ceil((OUT + 4 * (Math.floor(ROOM / 46) + 1)) / 65536);

// Why a scan stopped.
const ENDED = 0, // at the end of the piece, on a record's end
  SHORT = 1, // a record's fixed part runs past the end of the piece
  NOT_A_RECORD = 2, // a record has no record's signature
  LONG = 3; // a record's name, extra field or comment runs past the end

// The module's bytes: scan(from, to, out) goes through the records in memory
// [from, to), writes at `out` where each one whose name passes begins, and
// answers how many there were, leaving STATUS and STOP set. The automaton's
// table has a row of 256 steps for each state, one for each byte (name-test.js
// has a column for each kind of byte, which here would cost a load a byte),
// and a state is kept as where its row begins, so a step is an addition and
// a load; `found` means a word was read. The endings are built into the
// code, a compare a byte.
function assemble(endings, found) {
  // Locals: the three parameters, then where the name ends (X), the byte
  // being read (I), the automaton's state, how many were kept (N), where the
  // next record begins (NEXT) and why the scan stopped (WHY).
  const P = 0, TO = 1, AT = 2, X = 3, I = 4, STATE = 5, N = 6, NEXT = 7, WHY = 8;
  const stopIf = (why, test) => [...number(why), ...set(WHY), ...test, BRANCH_IF, 1];
  const code = [
    ...BLOCK, ...LOOP, // each record
    ...stopIf(ENDED, [...get(P), ...get(TO), NOT_BELOW]),
    ...stopIf(SHORT, [...get(P), ...number(46), ADD, ...get(TO), ABOVE]),
    ...stopIf(NOT_A_RECORD, [...get(P), ...word(0), ...number(0x02014b50), NE]),
    ...get(P), ...number(46), ADD, ...tee(I), ...get(P), ...half(28), ADD, ...set(X),
    ...get(X), ...get(P), ...half(30), ADD, ...get(P), ...half(32), ADD, ...set(NEXT),
    ...stopIf(LONG, [...get(NEXT), ...get(TO), ABOVE]),
    ...number(0), ...set(STATE),
    ...BLOCK, // leaving this one, the name is kept
    ...BLOCK, // leaving this one, none of the words was in it
    ...LOOP, // each byte of the name
    ...get(I), ...get(X), NOT_BELOW, BRANCH_IF, 1,
    ...get(STATE), ...get(I), ...one(0), ...number(1), SHL, ADD, ...half(STEP), ...set(STATE),
    ...get(STATE), ...number(found), EQ, BRANCH_IF, 2,
    ...get(I), ...number(1), ADD, ...set(I), BRANCH, 0,
    END, END,
  ];
  // Each ending, its last byte compared first: that is the one most names
  // differ from it in.
  for (const { codes, folds } of endings) {
    const length = codes.length;
    code.push(...BLOCK, ...get(X), ...get(P), ...number(46 + length), ADD, BELOW, BRANCH_IF, 0);
    for (let k = length - 1; k >= 0; k--)
      code.push(...get(X), ...number(length - k), SUB, ...one(0), ...(folds[k] ? [...number(folds[k]), OR] : []),
        ...number(codes[k]), NE, BRANCH_IF, 0);
    code.push(BRANCH, 1, END);
  }
  code.push(
    ...get(NEXT), ...set(P), BRANCH, 1, // not kept: on to the next
    END,
    ...get(AT), ...get(P), ...store(0), ...get(AT), ...number(4), ADD, ...set(AT),
    ...get(N), ...number(1), ADD, ...set(N),
    ...get(NEXT), ...set(P), BRANCH, 0,
    END, END,
    ...number(0), ...get(WHY), ...store(STATUS),
    ...number(0), ...get(P), ...store(STOP),
    ...get(N),
  );
  return wasmModule({ name: "scan", params: 3, locals: 6, result: true, pages: PAGES, code });
}

// The step table as the module keeps it, or null if it cannot.
function steps({ kind, kinds, step, found }) {
  const states = step.length / kinds;
  if (states * 512 > Math.min(WINDOW - STEP, found)) return null; // 127 states at most
  const rows = new Uint16Array(states * 256);
  for (let state = 0; state < states; state++)
    for (let byte = 0; byte < 256; byte++) {
      const to = step[state * kinds + kind[byte]];
      rows[state * 256 + byte] = to === found ? found : to * 512;
    }
  return rows;
}

const compiled = new WeakMap();

export function directoryScan(test) {
  const tables = test?.tables;
  if (!tables || typeof WebAssembly !== "object") return null;
  let made = compiled.get(tables);
  if (made === undefined) {
    const rows = steps(tables);
    made = rows && { rows, module: new WebAssembly.Module(assemble(tables.endings, tables.found)) };
    compiled.set(tables, made);
  }
  if (!made) return null;
  const { rows, module } = made;

  return (dir, keep) => {
    const { memory, scan } = new WebAssembly.Instance(module).exports;
    const bytes = new Uint8Array(memory.buffer),
      words = new Uint32Array(memory.buffer);
    new Uint16Array(memory.buffer, STEP, rows.length).set(rows);
    for (let base = 0; base < dir.length; ) {
      const length = Math.min(ROOM, dir.length - base),
        last = base + length === dir.length;
      bytes.set(new Uint8Array(dir.buffer, dir.byteOffset + base, length), WINDOW);
      const kept = scan(WINDOW, WINDOW + length, OUT);
      for (let k = 0; k < kept; k++) keep(base + words[OUT / 4 + k] - WINDOW);
      const status = words[STATUS / 4],
        stop = words[STOP / 4] - WINDOW;
      if (status === NOT_A_RECORD) throw Error("Invalid central directory entry");
      if (status === ENDED) base += length;
      else if (last || stop === 0) throw Error("Truncated archive directory");
      else base += stop;
    }
  };
}
