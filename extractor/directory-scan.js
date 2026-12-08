// Going through an archive's directory and testing every name, in
// WebAssembly: what most of reading the game's directory costs, and two to
// three times as fast as the same in script.
//
//   const scan = directoryScan(musicPath.bytes, ".wem");  // null if it cannot be had
//   scan(dir, (p) => ..., (p, number) => ...)
//
// `test` is a byte test made by name-test.js, whose tables the function here
// runs: a name passes when one of the test's words is anywhere in it, or it
// ends in one of its endings, exactly as `test(dir, start, end)` would say.
// Each record whose name passes is handed on, in the directory's order:
//
//   - to `numbered(p, number)` when `ending` is given and its name is a
//     number and that ending as numbered-names.js's take() would take it, and
//     its entry could be read (p4k-entry.js's checkEntryAt would not fail):
//     the caller need only note it;
//   - to `keep(p)` otherwise, for the caller to deal with as it would without
//     this scan, failing where the record fails.
//
// The records are checked as central-directory.js checks them on its way
// through, with the same messages: a record that begins past the end, or is
// not one, or runs past the end, throws, once every record before it has
// been handed on.
//
// The directory is copied into the module's memory a megabyte at a time
// (ROOM), so the memory it takes is about three megabytes whatever the size
// of the directory, and is let go with the scan. A megabyte is more than any
// record can be: 46 bytes and three lengths of at most 65,535.
//
// null when there is no WebAssembly, when `test` has no tables, or when its
// automaton is too large for the 16-bit steps kept here; the caller then
// goes through the directory in script.
import {
  ADD, ABOVE, BELOW, EQ, NE, NOT_ABOVE, NOT_BELOW, OR, SHL, SUB,
  NARROW, WIDEN, WIDE_ABOVE, WIDE_ADD, WIDE_TIMES,
  get, half, labelled, number, one, set, store, tee, wasmModule, wide, word,
} from "./wasm-module.js";

// Where things are in the module's memory.
const STATUS = 0, // why the last scan stopped (below)
  STOP = 4, // where it stopped: the record it did not finish, or the end
  STEP = 16, // the automaton's steps, 16 bits each, a row of 256 a state
  WINDOW = 65536, // a piece of the directory
  ROOM = 1 << 20, // as much of it as is there at a time
  OUT = WINDOW + ROOM, // two words for each record handed on: where it begins, and its number
  PAGES = Math.ceil((OUT + 8 * (Math.floor(ROOM / 46) + 1)) / 65536);

// Why a scan stopped.
const ENDED = 0, // at the end of the piece, on a record's end
  SHORT = 1, // a record's fixed part runs past the end of the piece
  NOT_A_RECORD = 2, // a record has no record's signature
  LONG = 3; // a record's name, extra field or comment runs past the end

// The top bit of a place handed on marks a numbered record.
const NUMBERED = 0x80000000;

// Locals: the three parameters, then where the name ends (X), the byte being
// read (I), the automaton's state, how many were handed on (N), where the
// next record begins (NEXT), why the scan stopped (WHY), where the number
// ends (TAIL), a byte (C), another place (J), where a folder began (PART),
// the extra field's end (EXTRA_END), a field (F) and the one after (G), the
// last ZIP64 and flags fields seen and their ends, and whether a walk of the
// fields came out (WHOLE). NUMBER is the one i64.
const P = 0, TO = 1, AT = 2, X = 3, I = 4, STATE = 5, N = 6, NEXT = 7, WHY = 8, TAIL = 9, C = 10, J = 11,
  PART = 12, EXTRA_END = 13, F = 14, G = 15, ZIP64 = 16, ZIP64_END = 17, FLAGS = 18, FLAGS_END = 19, WHOLE = 20,
  NUMBER = 21;

// The module's bytes: scan(from, to, out) goes through the records in memory
// [from, to), writes at `out` the two words of each record handed on, and
// answers how many there were, leaving STATUS and STOP set. The automaton's
// table has a row of 256 steps for each state, one for each byte (name-test.js
// has a column for each kind of byte, which here would cost a load a byte),
// and a state is kept as where its row begins, so a step is an addition and
// a load; `found` means a word was read. The endings are built into the
// code, a compare a byte.
function assemble(endings, found, numbered) {
  const code = labelled();
  const stopIf = (why, ...test) => code.push(...number(why), ...set(WHY), ...test).branchIf("out");
  // Whether the bytes before `end` are `codes`, either case of a letter where
  // `folds` says: the last compared first, which is the one most names
  // differ in. Branches to `miss` where they are not; the caller has seen
  // that the name is long enough.
  const ends = (end, { codes, folds }, miss) => {
    for (let k = codes.length - 1; k >= 0; k--)
      code.push(...get(end), ...number(codes.length - k), SUB, ...one(0), ...(folds[k] ? [...number(folds[k]), OR] : []),
        ...number(codes[k]), NE).branchIf(miss);
  };
  // Hands the record on: its place, its number (0 if none), and on to the next.
  const handOn = (mark) => {
    code.push(...get(AT), ...get(P), ...(mark ? [...number(NUMBERED | 0), OR] : []), ...store(0));
    code.push(...get(AT), ...(mark ? [...get(NUMBER), NARROW] : number(0)), ...store(4));
    code.push(...get(AT), ...number(8), ADD, ...set(AT), ...get(N), ...number(1), ADD, ...set(N));
    code.push(...get(NEXT), ...set(P)).branch("records");
  };
  // p4k-entry.js's walk of the extra field [X, EXTRA_END): WHOLE is 0 where
  // the fields do not add up, and ZIP64 and FLAGS say where the last of each
  // begins (-1 for none), as `seen` does.
  const walk = (inclusive) => {
    code.push(...number(-1), ...set(ZIP64), ...number(-1), ...set(FLAGS), ...number(1), ...set(WHOLE));
    code.push(...get(X), ...set(F));
    code.block("walked", () => code.loop("fields", () => {
      code.push(...get(F), ...get(EXTRA_END), NOT_BELOW).branchIf("walked");
      code.push(...number(0), ...set(WHOLE));
      code.push(...get(F), ...number(4), ADD, ...get(EXTRA_END), ABOVE).branchIf("walked");
      code.push(...get(F), ...get(F), ...half(2), ADD, ...(inclusive ? [] : [...number(4), ADD]), ...set(G));
      code.push(...get(G), ...get(F), ...number(4), ADD, BELOW).branchIf("walked");
      code.push(...get(G), ...get(EXTRA_END), ABOVE).branchIf("walked");
      code.push(...number(1), ...set(WHOLE));
      code.block("zip64", () => {
        code.push(...get(F), ...half(0), ...number(1), NE).branchIf("zip64");
        code.push(...get(F), ...number(4), ADD, ...set(ZIP64), ...get(G), ...set(ZIP64_END));
      });
      code.block("flags", () => {
        code.push(...get(F), ...half(0), ...number(0x5002), NE).branchIf("flags");
        code.push(...get(F), ...number(4), ADD, ...set(FLAGS), ...get(G), ...set(FLAGS_END));
      });
      code.push(...get(G), ...set(F)).branch("fields");
    }));
  };
  // p4k-entry.js's value(): the record's 32-bit value at `at`, and where it
  // says it overflowed, the next ZIP64 value, which must be there and below
  // 2^53. Branches to `fails` where value() would throw.
  const value = (at, fails) => code.block("small", () => {
    code.push(...get(P), ...word(at), ...number(-1), NE).branchIf("small");
    code.push(...get(ZIP64), ...number(-1), EQ).branchIf(fails);
    code.push(...get(ZIP64), ...number(8), ADD, ...get(ZIP64_END), ABOVE).branchIf(fails);
    code.push(...get(ZIP64), ...word(4), ...number(0x1fffff), ABOVE).branchIf(fails);
    code.push(...get(ZIP64), ...number(8), ADD, ...set(ZIP64));
  });

  code.block("out", () => code.loop("records", () => {
    stopIf(ENDED, ...get(P), ...get(TO), NOT_BELOW);
    stopIf(SHORT, ...get(P), ...number(46), ADD, ...get(TO), ABOVE);
    stopIf(NOT_A_RECORD, ...get(P), ...word(0), ...number(0x02014b50), NE);
    code.push(...get(P), ...number(46), ADD, ...tee(I), ...get(P), ...half(28), ADD, ...set(X));
    code.push(...get(X), ...get(P), ...half(30), ADD, ...tee(EXTRA_END), ...get(P), ...half(32), ADD, ...set(NEXT));
    stopIf(LONG, ...get(NEXT), ...get(TO), ABOVE);
    code.push(...number(0), ...set(STATE));
    code.block("passes", () => {
      code.block("no word", () => code.loop("bytes", () => {
        code.push(...get(I), ...get(X), NOT_BELOW).branchIf("no word");
        code.push(...get(STATE), ...get(I), ...one(0), ...number(1), SHL, ADD, ...half(STEP), ...tee(STATE));
        code.push(...number(found), EQ).branchIf("passes");
        code.push(...get(I), ...number(1), ADD, ...set(I)).branch("bytes");
      }));
      for (const ending of endings)
        code.block("not this ending", () => {
          code.push(...get(X), ...get(P), ...number(46 + ending.codes.length), ADD, BELOW).branchIf("not this ending");
          ends(X, ending, "not this ending");
          code.branch("passes");
        });
      code.push(...get(NEXT), ...set(P)).branch("records"); // fails the test
    });
    if (numbered) {
      code.block("as it is", () => {
        // numbered-names.js's take(): the ending, after a number from 0 to
        // 2^32 - 1 spelled as that number is, after a slash or nothing.
        const L = numbered.codes.length;
        code.push(...get(X), ...number(L), SUB, ...tee(TAIL), ...get(P), ...number(46), ADD, NOT_ABOVE).branchIf("as it is");
        ends(X, numbered, "as it is");
        code.push(...get(TAIL), ...number(1), SUB, ...set(I));
        code.block("digits", () => code.loop("digit", () => {
          code.push(...get(I), ...get(P), ...number(46), ADD, BELOW).branchIf("digits");
          code.push(...get(TAIL), ...get(I), SUB, ...number(11), ABOVE).branchIf("digits");
          code.push(...get(I), ...one(0), ...number(48), SUB, ...number(9), ABOVE).branchIf("digits");
          code.push(...get(I), ...number(1), SUB, ...set(I)).branch("digit");
        }));
        // TAIL - 1 - I digits, from 1 to 10, no zero first unless alone.
        code.push(...get(TAIL), ...number(1), SUB, ...get(I), SUB, ...tee(J), ...number(1), SUB, ...number(9), ABOVE).branchIf("as it is");
        code.block("one digit", () => {
          code.push(...get(J), ...number(1), EQ).branchIf("one digit");
          code.push(...get(I), ...one(1), ...number(48), EQ).branchIf("as it is");
        });
        code.push(...wide(0), ...set(NUMBER), ...get(I), ...number(1), ADD, ...set(J));
        code.block("counted", () => code.loop("count", () => {
          code.push(...get(J), ...get(TAIL), NOT_BELOW).branchIf("counted");
          code.push(...get(NUMBER), ...wide(10), WIDE_TIMES, ...get(J), ...one(0), ...number(48), SUB, WIDEN, WIDE_ADD, ...set(NUMBER));
          code.push(...get(J), ...number(1), ADD, ...set(J)).branch("count");
        }));
        code.push(...get(NUMBER), ...wide(0xffffffff), WIDE_ABOVE).branchIf("as it is");
        // A slash before the number, unless it begins the name.
        code.block("after a slash", () => {
          code.push(...get(I), ...get(P), ...number(46), ADD, BELOW).branchIf("after a slash");
          code.push(...get(I), ...one(0), ...tee(C), ...number(47), EQ).branchIf("after a slash");
          code.push(...get(C), ...number(92), EQ).branchIf("after a slash");
          code.branch("as it is");
        });
        // unsafeFolders over [P + 46, I]: a slash first, a colon, or a part
        // that is "." or "..".
        code.block("safe", () => {
          code.push(...get(I), ...get(P), ...number(46), ADD, BELOW).branchIf("safe");
          code.push(...get(P), ...one(46), ...tee(C), ...number(47), EQ).branchIf("as it is");
          code.push(...get(C), ...number(92), EQ).branchIf("as it is");
          code.push(...get(P), ...number(46), ADD, ...tee(J), ...set(PART));
          code.loop("folder byte", () => {
            code.push(...get(J), ...get(I), ABOVE).branchIf("safe");
            code.push(...get(J), ...one(0), ...tee(C), ...number(58), EQ).branchIf("as it is");
            code.block("not a slash", () => {
              code.block("a slash", () => {
                code.push(...get(C), ...number(47), EQ).branchIf("a slash");
                code.push(...get(C), ...number(92), EQ).branchIf("a slash");
                code.branch("not a slash");
              });
              code.block("a fine part", () => {
                code.push(...get(PART), ...one(0), ...number(46), NE).branchIf("a fine part");
                code.push(...get(J), ...get(PART), SUB, ...number(1), EQ).branchIf("as it is");
                code.push(...get(J), ...get(PART), SUB, ...number(2), NE).branchIf("a fine part");
                code.push(...get(PART), ...one(1), ...number(46), EQ).branchIf("as it is");
              });
              code.push(...get(J), ...number(1), ADD, ...set(PART));
            });
            code.push(...get(J), ...number(1), ADD, ...set(J)).branch("folder byte");
          });
        });
        // p4k-entry.js's readRecord, which must not fail: the fields walked
        // with each field's length counting its header, and if they do not
        // add up so or hold no flags, without; then the flags, then size,
        // packed size and header offset.
        walk(true);
        code.block("walked so", () => {
          code.block("again", () => {
            code.push(...get(WHOLE), ...number(0), EQ).branchIf("again");
            code.push(...get(FLAGS), ...number(-1), NE).branchIf("walked so");
          });
          walk(false);
          code.push(...get(WHOLE), ...number(0), EQ).branchIf("as it is");
        });
        code.block("flags fine", () => {
          code.push(...get(FLAGS), ...number(-1), EQ).branchIf("flags fine");
          code.push(...get(FLAGS), ...get(FLAGS_END), EQ).branchIf("as it is");
        });
        value(24, "as it is");
        value(20, "as it is");
        value(42, "as it is");
        handOn(true);
      });
    }
    handOn(false);
  }));
  code.push(...number(0), ...get(WHY), ...store(STATUS));
  code.push(...number(0), ...get(P), ...store(STOP));
  code.push(...get(N));
  return wasmModule({ name: "scan", params: 3, locals: 18, wideLocals: 1, result: true, pages: PAGES, code: code.bytes });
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

// An ending as numbered-names.js takes it: its lowered bytes and case bits.
function endingOf(ending) {
  if (!/^[!-~]+$/.test(ending) || /[\\/:]/.test(ending))
    throw Error("A numbered name's ending is ASCII, with no slash or colon in it");
  const codes = Uint8Array.from(ending.toLowerCase(), (c) => c.charCodeAt(0));
  return { codes, folds: codes.map((code) => (code >= 97 && code <= 122 ? 32 : 0)) };
}

// Modules made, by test and ending.
const compiled = new WeakMap();

export function directoryScan(test, ending) {
  const tables = test?.tables;
  if (!tables || typeof WebAssembly !== "object") return null;
  let byEnding = compiled.get(tables);
  if (!byEnding) compiled.set(tables, (byEnding = new Map()));
  let made = byEnding.get(ending ?? "");
  if (made === undefined) {
    const rows = steps(tables);
    made = rows && {
      rows,
      module: new WebAssembly.Module(assemble(tables.endings, tables.found, ending ? endingOf(ending) : null)),
    };
    byEnding.set(ending ?? "", made);
  }
  if (!made) return null;
  const { rows, module } = made;

  return (dir, keep, numbered = (p) => keep(p)) => {
    const { memory, scan } = new WebAssembly.Instance(module).exports;
    const bytes = new Uint8Array(memory.buffer),
      words = new Uint32Array(memory.buffer);
    new Uint16Array(memory.buffer, STEP, rows.length).set(rows);
    for (let base = 0; base < dir.length; ) {
      const length = Math.min(ROOM, dir.length - base),
        last = base + length === dir.length;
      bytes.set(new Uint8Array(dir.buffer, dir.byteOffset + base, length), WINDOW);
      const count = scan(WINDOW, WINDOW + length, OUT),
        from = base - WINDOW;
      for (let k = OUT / 4, end = k + 2 * count; k < end; k += 2) {
        const place = words[k];
        if (place < NUMBERED) keep(from + place);
        else numbered(from + place - NUMBERED, words[k + 1]);
      }
      const status = words[STATUS / 4],
        stop = words[STOP / 4] - WINDOW;
      if (status === NOT_A_RECORD) throw Error("Invalid central directory entry");
      if (status === ENDED) base += length;
      else if (last || stop === 0) throw Error("Truncated archive directory");
      else base += stop;
    }
  };
}
