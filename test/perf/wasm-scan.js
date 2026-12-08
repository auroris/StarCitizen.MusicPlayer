// A trial, not part of the index: going through an archive's directory and
// testing every name in WebAssembly, beside the same in script, which is
// most of what reading the directory still costs (central-directory.js with
// name-test.js's byte test). It checks that the two keep exactly the same
// records, then times them on a made-up directory the size of the game's.
//
//   node --expose-gc test/perf/wasm-scan.js [--entries 1200000] [--share 0.4] [--rounds 7]
//
// When written, script took 170 to 250 ms for 1.2 million names and the
// function here 60 to 110 ms, with 27 ms more to copy the directory into its
// memory. docs/continuation.md says what building it in would take.
//
// The function is put together from its instructions, as browser/aes.js's
// is. Its tables are name-test.js's (the words are copied below, and the
// check fails if they stop agreeing): `kind` gives each byte its column, and
// `step` the state after it, with one change that suits a machine: a state
// is kept as where its row begins, so a step is an addition and a load.
import { parseArgs } from "node:util";
import { musicPath } from "../../extractor/archive-entry.js";
import { directoryRecord } from "../helpers/p4k-builder.js";
import { MB, compare, fillerName, random, wantsCollections, webBuffer } from "./common.js";

const { values } = parseArgs({
  options: {
    entries: { type: "string", default: "1200000" },
    share: { type: "string", default: "0.4" },
    rounds: { type: "string", default: "7" },
  },
});
const ENTRIES = Number(values.entries);

// musicPath's words (archive-entry.js): anywhere in a name, or ending it.
const WITHIN = ["wwise", "music", "gameaudio", ".ogg", "soundbank", "jukebox", "soundtrack"],
  ENDING = [".bnk", ".wem"];
const FOUND = 0xffff;

// Aho and Corasick's automaton over the words, as name-test.js makes it.
function automaton(words) {
  const kind = new Uint8Array(256);
  let kinds = 1;
  for (const word of words)
    for (const letter of word) {
      const code = letter.charCodeAt(0);
      if (kind[code]) continue;
      kind[code] = kinds;
      if (code >= 97 && code <= 122) kind[code - 32] = kinds;
      kinds++;
    }
  const tree = [new Int32Array(kinds).fill(-1)],
    ends = [false];
  for (const word of words) {
    let state = 0;
    for (const letter of word) {
      const k = kind[letter.charCodeAt(0)];
      if (tree[state][k] < 0) {
        tree[state][k] = tree.length;
        tree.push(new Int32Array(kinds).fill(-1));
        ends.push(false);
      }
      state = tree[state][k];
    }
    ends[state] = true;
  }
  const back = new Int32Array(tree.length),
    order = [];
  for (let k = 0; k < kinds; k++) {
    if (tree[0][k] < 0) tree[0][k] = 0;
    else order.push(tree[0][k]);
  }
  for (let next = 0; next < order.length; next++) {
    const state = order[next];
    if (ends[back[state]]) ends[state] = true;
    for (let k = 0; k < kinds; k++) {
      const child = tree[state][k];
      if (child < 0) tree[state][k] = tree[back[state]][k];
      else {
        back[child] = tree[back[state]][k];
        order.push(child);
      }
    }
  }
  // Each state as the offset of its row of 16-bit steps.
  const step = new Uint16Array(tree.length * kinds);
  tree.forEach((row, state) => row.forEach((to, k) => (step[state * kinds + k] = ends[to] ? FOUND : to * kinds * 2)));
  return { kind, step };
}

// Where things are in the module's memory.
const KIND = 0, // 256 bytes: each byte's column
  STEP = 256, // the steps, 16 bits each
  DATA = 65536; // the directory, then the places of the records kept

// The module's bytes: scan(from, to, out) goes through the records in memory
// [from, to), writes at `out` where each one whose name is kept begins, and
// answers how many there were. The records are taken to be whole and sound:
// central-directory.js's checks of each are not made here.
function assemble() {
  const unsigned = (value) => {
    const out = [];
    do {
      const low = value & 127;
      value >>>= 7;
      out.push(value ? low | 128 : low);
    } while (value);
    return out;
  };
  const signed = (value) => {
    const out = [];
    for (;;) {
      const low = value & 127;
      value >>= 7;
      if ((value === 0 && !(low & 64)) || (value === -1 && low & 64)) return [...out, low];
      out.push(low | 128);
    }
  };
  const get = (local) => [0x20, local],
    set = (local) => [0x21, local],
    tee = (local) => [0x22, local],
    number = (value) => [0x41, ...signed(value)],
    word = (offset) => [0x28, 2, ...unsigned(offset)], // i32.load
    half = (offset) => [0x2f, 1, ...unsigned(offset)], // i32.load16_u
    one = (offset) => [0x2d, 0, ...unsigned(offset)], // i32.load8_u
    store = [0x36, 2, 0],
    ADD = 0x6a, SUB = 0x6b, SHL = 0x74, OR = 0x72, EQ = 0x46, BELOW = 0x49, NOT_BELOW = 0x4f,
    BLOCK = [0x02, 0x40], LOOP = [0x03, 0x40], BRANCH = 0x0c, BRANCH_IF = 0x0d, END = 0x0b;
  // Locals: the three parameters, then where the name ends (X), the byte
  // being read (I), the automaton's state, how many were kept (N) and the
  // name's last four bytes with their letters lowered (TAIL).
  const P = 0, TO = 1, OUT = 2, X = 3, I = 4, STATE = 5, N = 6, TAIL = 7;
  // On to the record after this one: past its name, extra field and comment.
  const next = [...get(X), ...get(P), ...half(30), ADD, ...get(P), ...half(32), ADD, ...set(P)];
  // An ending's four bytes as the word they load as, lowest byte first.
  const loaded = (ending) => ending.charCodeAt(0) | (ending.charCodeAt(1) << 8) | (ending.charCodeAt(2) << 16) | (ending.charCodeAt(3) << 24);
  const code = [
    ...BLOCK, ...LOOP, // each record
    ...get(P), ...get(TO), NOT_BELOW, BRANCH_IF, 1,
    ...get(P), ...number(46), ADD, ...tee(I), ...get(P), ...half(28), ADD, ...set(X),
    ...number(0), ...set(STATE),
    ...BLOCK, // leaving this one, the name is kept
    ...BLOCK, // leaving this one, none of the words was in it
    ...LOOP, // each byte of the name
    ...get(I), ...get(X), NOT_BELOW, BRANCH_IF, 1,
    ...get(STATE), ...get(I), ...one(0), ...one(KIND), ...number(1), SHL, ADD, ...half(STEP), ...tee(STATE),
    ...number(FOUND), EQ, BRANCH_IF, 2,
    ...get(I), ...number(1), ADD, ...set(I), BRANCH, 0, END,
    END,
    ...BLOCK, // leaving this one, it has neither ending
    ...get(X), ...get(P), ...number(50), ADD, BELOW, BRANCH_IF, 0, // fewer than four bytes of name
    ...get(X), ...number(4), SUB, ...word(0), ...number(0x20202000), OR, ...tee(TAIL),
    ...number(loaded(ENDING[0])), EQ, BRANCH_IF, 1,
    ...get(TAIL), ...number(loaded(ENDING[1])), EQ, BRANCH_IF, 1,
    END,
    ...next, BRANCH, 1, // not kept
    END,
    ...get(OUT), ...get(P), ...store, ...get(OUT), ...number(4), ADD, ...set(OUT),
    ...get(N), ...number(1), ADD, ...set(N),
    ...next, BRANCH, 0,
    END, END,
    ...get(N), END,
  ];
  const list = (items) => [...unsigned(items.length), ...items.flat()],
    section = (id, content) => [id, ...unsigned(content.length), ...content],
    named = (text) => [...unsigned(text.length), ...[...text].map((c) => c.charCodeAt(0))];
  const body = [...list([[5, 0x7f]]), ...code]; // five locals of its own, all i32
  return Uint8Array.from([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, list([[0x60, ...list([[0x7f], [0x7f], [0x7f]]), ...list([[0x7f]])]])), // (i32, i32, i32) to i32
    ...section(3, list([[0]])),
    ...section(5, list([[0, 1]])), // one page to begin with
    ...section(7, list([[...named("memory"), 2, 0], [...named("scan"), 0, 0]])),
    ...section(10, list([[...unsigned(body.length), ...body]])),
  ]);
}

// Both endings are a full stop and three letters, which the test of the last
// four bytes is written for.
if (ENDING.length !== 2 || ENDING.some((ending) => !/^\.[a-z]{3}$/.test(ending))) throw Error("The endings are not what the function tests for");

function scanner() {
  const { memory, scan } = new WebAssembly.Instance(new WebAssembly.Module(assemble())).exports;
  const { kind, step } = automaton(WITHIN);
  if (STEP + step.length * 2 > DATA) throw Error("The steps do not fit before the directory");
  let bytes = new Uint8Array(memory.buffer);
  bytes.set(kind, KIND);
  new Uint16Array(memory.buffer, STEP, step.length).set(step);
  return {
    // Room for a directory of `length` bytes and the places of `records` records.
    room(length, records) {
      const pages = Math.ceil((DATA + length + 4 + 4 * records) / 65536) - memory.buffer.byteLength / 65536;
      if (pages > 0) memory.grow(pages);
      bytes = new Uint8Array(memory.buffer);
    },
    copy: (dir) => bytes.set(dir, DATA),
    // The places in the directory of the records kept, in order.
    scan(length) {
      const out = DATA + length + ((4 - (length & 3)) & 3);
      return new Uint32Array(memory.buffer, out, scan(DATA, DATA + length, out));
    },
  };
}

// The same in script, as central-directory.js goes about it.
function inScript(dir, keep = () => {}) {
  let kept = 0;
  for (let p = 0; p < dir.length; ) {
    const x = p + 46 + dir.readUInt16LE(p + 28);
    if (musicPath.bytes(dir, p + 46, x)) {
      keep(p);
      kept++;
    }
    p = x + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
  }
  return kept;
}

const rand = random(12345),
  records = [];
for (let i = 0; i < ENTRIES; i++)
  records.push(directoryRecord({ name: fillerName(i, rand, Number(values.share)), size: 2_000_000, packed: 1_500_000, header: i * 4096 }, { spare: 136 }));
// A few names of every kind the test tells apart, so that agreeing means more
// than agreeing about recordings.
for (const name of ["Data/Libs/GameAudio/Music.xml", "Data/Sounds/wwise/Init.bnk", "a.BNK", "a.WeM", "x.wem.bak", "x.bn", ".ogg",
  "mods/JukeboxMusic/Anthem.OGG", "SoundTrack/1.dat", "Data/soundbanks/x", "Data/Objects/ship.cgf", "wem", "", "a/b/c.w", "musi", "MUSIC"])
  records.push(directoryRecord({ name, size: 1 }, { spare: 136 }));
const native = Buffer.concat(records);
records.length = 0;
const Web = webBuffer(),
  web = Web.from(native.buffer, native.byteOffset, native.length);
console.log(`${ENTRIES.toLocaleString("en")} entries, ${(native.length / MB).toFixed(0)} MB of directory`);
wantsCollections();

const assembled = scanner();
assembled.room(native.length, ENTRIES + 16);
assembled.copy(native);
{
  const places = [];
  inScript(native, (p) => places.push(p));
  const kept = assembled.scan(native.length);
  if (kept.length !== places.length || places.some((p, k) => kept[k] - DATA !== p))
    throw Error(`The function keeps ${kept.length} records and script ${places.length}, or not the same ones`);
  console.log(`both keep the same ${kept.length.toLocaleString("en")} records`);
}
for (const [label, dir] of [["Node's Buffer (the desktop app, the CLI)", native], ["the buffer package's (the web worker)", web]]) {
  console.log(label + ":");
  compare({
    "in script": () => inScript(dir),
    "in WebAssembly, the directory already in its memory": () => assembled.scan(dir.length).length,
    "copying the directory into its memory": () => assembled.copy(dir),
  }, Number(values.rounds));
}
