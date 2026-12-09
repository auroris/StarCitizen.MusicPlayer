import test from "node:test";
import assert from "node:assert/strict";
import { directoryWalker } from "../../../extractor/directory-walk.ts";
import { nameTest } from "../../../extractor/name-test.ts";
import { musicPath, RECORDINGS } from "../../../extractor/archive-entry.ts";
import { parseCentralDirectory } from "../../../extractor/central-directory.ts";
import { directoryRecord } from "../../helpers/p4k-builder.js";

// The walk in WebAssembly, as central-directory.js takes it: the records
// kept and those kept by number, in the directory's order, handed to `keep`
// and `numbered`, then the failure it stopped at thrown.
const directoryScan = (bytes, ending) => (dir, keep, numbered = (p) => keep(p)) => {
  const { kept, numbered: pairs, failure } = directoryWalker(bytes, ending)(dir);
  for (let i = 0, j = 0; i < kept.length || j < pairs.length; ) {
    if (j < pairs.length && (i === kept.length || pairs[j] < kept[i])) (numbered(pairs[j], pairs[j + 1]), (j += 2));
    else keep(kept[i++]);
  }
  if (failure) throw Error(failure);
};

// The walk in script, the reference the module is held to: the records it
// keeps, then the message it stops with, if any.
function inScript(dir, bytes) {
  const kept = [];
  try {
    for (let p = 0; p < dir.length; ) {
      if (p + 46 > dir.length) throw Error("Truncated archive directory");
      if (dir.readUInt32LE(p) !== 0x02014b50) throw Error("Invalid central directory entry");
      const x = p + 46 + dir.readUInt16LE(p + 28),
        next = x + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
      if (next > dir.length) throw Error("Truncated archive directory");
      if (bytes(dir, p + 46, x)) kept.push(p);
      p = next;
    }
  } catch (error) {
    return { kept, error: error.message };
  }
  return { kept, error: undefined };
}
function inWasm(dir, bytes) {
  const kept = [];
  try {
    directoryScan(bytes)(dir, (p) => kept.push(p));
  } catch (error) {
    return { kept, error: error.message };
  }
  return { kept, error: undefined };
}

const NAMES = [
  "Data/Libs/GameAudio/Music.xml", "Data/Sounds/wwise/Init.bnk", "a.BNK", "a.WeM", "x.wem.bak", "x.bn", ".ogg",
  "mods/JukeboxMusic/Anthem.OGG", "SoundTrack/1.dat", "Data/soundbanks/x", "Data/Objects/ship.cgf", "wem", "", "a/b/c.w",
  "musi", "MUSIC", "Data/Sounds/wwise/Media/123456.wem", "bnk", ".bnk", "a.bnK", "wwiſe", "músic", "soundsoundbank",
  "x/1.wem", "Data/Textures/plain_0001.dds.3", "Ünïcödé/name.wem", "gamegameaudio", "a.og",
];

function random(seed) {
  return () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
}
const recordOf = (name, rand) =>
  directoryRecord({ name, size: 10, header: 0 }, { spare: Math.floor(rand() * 300) });

test("a test with no tables has every record walked and kept", () => {
  const rand = random(3);
  const dir = Buffer.concat(NAMES.map((name) => recordOf(name, rand)));
  for (const test of [undefined, () => true]) {
    const { kept, numbered, failure } = directoryWalker(test, ".wem")(dir);
    assert.deepEqual([...kept], inScript(dir, () => true).kept);
    assert.deepEqual([numbered.length, failure], [0, null]);
  }
});

test("it keeps the records the byte test keeps, over many pieces", () => {
  const rand = random(7),
    records = [];
  // Over three megabytes, so that records straddle the pieces it is copied in.
  for (let i = 0; records.reduce((n, r) => n + r.length, 0) < 3.2 * 2 ** 20; i++)
    records.push(recordOf(rand() < 0.3 ? NAMES[i % NAMES.length] : `Data/Objects/thing_${i}${rand() < 0.5 ? ".wem" : ".cgf"}`, rand));
  const dir = Buffer.concat(records);
  const script = inScript(dir, musicPath.bytes);
  assert.equal(script.error, undefined);
  assert.ok(script.kept.length > 1000);
  assert.deepEqual(inWasm(dir, musicPath.bytes), script);
  // And on the web worker's Buffer, whose bytes lie at an offset of their own.
  const offset = Buffer.alloc(dir.length + 13);
  dir.copy(offset, 13);
  assert.deepEqual(inWasm(offset.subarray(13), musicPath.bytes), script);
});

test("other words and endings, of any length, run the same", () => {
  const tests = [
    nameTest({ within: ["a"], ending: [".x"] }),
    nameTest({ within: [], ending: [".longending", "q"] }),
    nameTest({ within: ["abab", "bab", "b.c"], ending: [] }),
    nameTest({}),
  ];
  const rand = random(3),
    letters = "abAB.cxqQXlongendingLONGENDING/\\é",
    records = [];
  for (let i = 0; i < 4000; i++) {
    let name = "";
    for (let n = Math.floor(rand() * 16); n > 0; n--) name += letters[Math.floor(rand() * letters.length)];
    records.push(directoryRecord({ name: Buffer.from(name), size: 1 }, { spare: 0 }));
  }
  const dir = Buffer.concat(records);
  for (const t of tests) assert.deepEqual(inWasm(dir, t.bytes), inScript(dir, t.bytes));
});

test("a broken directory fails as it does in script, after the records before the break", () => {
  const rand = random(11),
    records = [];
  for (let i = 0; i < 30000; i++) records.push(recordOf(NAMES[i % NAMES.length], rand));
  const whole = Buffer.concat(records);
  const starts = [];
  for (let p = 0; p < whole.length; p += 46 + whole.readUInt16LE(p + 28) + whole.readUInt16LE(p + 30)) starts.push(p);
  const cases = [];
  // Cut anywhere: in a record's fixed part, its name, its extra field; near
  // the pieces' edges too.
  for (const at of [1, 45, 46, 47, 2 ** 20 - 3, 2 ** 20, 2 ** 20 + 50, whole.length - 1, whole.length - 40])
    cases.push(whole.subarray(0, at));
  for (const k of [0, 5, starts.length >> 1, starts.length - 1]) {
    // A record that is not one.
    const bad = Buffer.from(whole);
    bad[starts[k]] ^= 1;
    cases.push(bad);
    // A name, extra field or comment running past the end.
    for (const field of [28, 30, 32]) {
      const long = Buffer.from(whole);
      long.writeUInt16LE(0xffff, starts[k] + field);
      cases.push(long);
    }
  }
  for (const dir of cases) {
    const script = inScript(dir, musicPath.bytes);
    assert.ok(script.error, "each case is broken");
    assert.deepEqual(inWasm(dir, musicPath.bytes), script);
  }
});

test("the directory read through it is the same Map, and fails the same way", () => {
  const rand = random(5),
    names = [];
  for (let i = 0; i < 20000; i++) names.push(rand() < 0.5 ? NAMES[i % NAMES.length] : `Data/Sounds/wwise/Media/${i}.wem`);
  const dir = Buffer.concat(names.map((name) => recordOf(name, rand)));
  // The same filter with a byte test that has no tables: every record is
  // walked and kept, and the filter's script says.
  const plain = Object.assign((name) => musicPath(name), { bytes: (d, s, e) => musicPath.bytes(d, s, e) });
  for (const options of [undefined, RECORDINGS]) {
    const fast = parseCentralDirectory(dir, musicPath, options),
      slow = parseCentralDirectory(dir, plain, options);
    assert.deepEqual([...fast.entries()], [...slow.entries()]);
  }
  // A kept name that is unsafe, before a break: the name's error comes first.
  const unsafe = Buffer.concat([dir, recordOf("../music.xml", rand), dir.subarray(0, 60)]);
  assert.throws(() => parseCentralDirectory(unsafe, musicPath, RECORDINGS), /Invalid archive path/);
  assert.throws(() => parseCentralDirectory(unsafe, plain, RECORDINGS), /Invalid archive path/);
  const truncated = Buffer.concat([dir, dir.subarray(0, 60)]);
  assert.throws(() => parseCentralDirectory(truncated, musicPath, RECORDINGS), /Truncated archive directory/);
});

// A record of bytes chosen to try every turn of numbered-names.js's take()
// and p4k-entry.js's checkEntryAt: names that are nearly numbered, and extra
// fields that nearly add up.
function oddRecord(rand) {
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const digits = pick(["0", "7", "00", "01", "10", "123456789", "4294967295", "4294967296", "9999999999", "0123456789",
    "12345678901", "99999999999", "", "1a2", "42"]);
  const folder = pick(["", "a/", "/", "\\", "Data/Sounds/wwise/Media/", "c:/", "a:b/", "./", "../", "a/./", "a/../", "a/.b/", "..a/",
    "a/.../", "a//", ".\\", "a\\..\\", "x.", "music"]);
  const ending = pick([".wem", ".WEM", ".WeM", ".wem.", ".we", "wem", ".bnk", ""]);
  const name = Buffer.from(folder + digits + ending);
  const field = (id, payload, inclusive) => {
    const head = Buffer.alloc(4);
    head.writeUInt16LE(id, 0);
    head.writeUInt16LE(payload.length + (inclusive ? 4 : 0), 2);
    return Buffer.concat([head, payload]);
  };
  const inclusive = rand() < 0.7,
    fields = [],
    wide = (n) => {
      const b = Buffer.alloc(8);
      b.writeBigUInt64LE(BigInt(n));
      return b;
    };
  const overflow = [rand() < 0.6, rand() < 0.6, rand() < 0.5];
  const values = Array.from({ length: Math.floor(rand() * 4) }, () => wide(pick([5, 2 ** 40, 2 ** 53 - 1, 2 ** 53, 2 ** 60])));
  if (rand() < 0.85) fields.push(field(1, Buffer.concat(values).subarray(0, rand() < 0.9 ? undefined : 5), inclusive));
  if (rand() < 0.8) fields.push(field(0x5002, Buffer.from(rand() < 0.9 ? [rand() < 0.5 ? 1 : 0, 0] : []), inclusive));
  if (rand() < 0.3) fields.push(field(1, wide(9), inclusive)); // a second ZIP64 field, the last one counting
  if (rand() < 0.4) fields.push(field(0x1234, Buffer.alloc(Math.floor(rand() * 20)), inclusive));
  let extra = Buffer.concat(fields);
  if (rand() < 0.1) extra = Buffer.concat([extra, Buffer.alloc(Math.floor(rand() * 4))]); // fields that do not add up
  if (rand() < 0.05 && extra.length > 3) extra.writeUInt16LE(0xffff, 2);
  const record = Buffer.alloc(46);
  record.writeUInt32LE(0x02014b50);
  record.writeUInt32LE(overflow[1] ? 0xffffffff : 100, 20);
  record.writeUInt32LE(overflow[0] ? 0xffffffff : 200, 24);
  record.writeUInt32LE(overflow[2] ? 0xffffffff : 300, 42);
  record.writeUInt16LE(name.length, 28);
  record.writeUInt16LE(extra.length, 30);
  return Buffer.concat([record, name, extra]);
}

// numbered-names.js's take() as it was in script, the reference for the
// walk's: whether the name [start, end) of `dir` is a number from 0 to
// 2^32 - 1 spelled as that number is, then `ending` in either case, after a
// slash or nothing, in folders unsafeArchivePath lets in.
function takes(dir, start, end, ending) {
  const codes = Buffer.from(ending.toLowerCase()), tail = end - codes.length;
  if (tail <= start) return false;
  for (let k = 0; k < codes.length; k++) {
    const fold = codes[k] >= 97 && codes[k] <= 122 ? 32 : 0;
    if ((dir[tail + k] | fold) !== codes[k]) return false;
  }
  let i = tail - 1,
    number = 0;
  for (let scale = 1; i >= start && tail - i <= 11; i--, scale *= 10) {
    const c = dir[i];
    if (c < 48 || c > 57) break;
    number += (c - 48) * scale;
  }
  const digits = tail - 1 - i;
  if (digits < 1 || digits > 10 || number > 0xffffffff || (digits > 1 && dir[i + 1] === 48)) return false;
  if (i >= start && dir[i] !== 47 && dir[i] !== 92) return false;
  if (i < start) return true;
  if (dir[start] === 47 || dir[start] === 92) return false;
  for (let j = start, part = start; j <= i; j++) {
    const c = dir[j];
    if (c === 58) return false;
    if (c !== 47 && c !== 92) continue;
    if (dir[part] === 46 && (j - part === 1 || (j - part === 2 && dir[part + 1] === 46))) return false;
    part = j + 1;
  }
  return true;
}

test("it tells numbered records whose entries can be read exactly as the script's take() and checkEntryAt do", async () => {
  const { checkEntryAt } = await import("../../../extractor/p4k-entry.ts");
  const rand = random(99),
    records = [];
  for (let i = 0; i < 60000; i++) records.push(oddRecord(rand));
  const dir = Buffer.concat(records);
  // In script: which of the records the byte test keeps are numbered and readable.
  const expected = [],
    taker = { take: (p, start, end) => takes(dir, start, end, ".wem") };
  for (const p of inScript(dir, musicPath.bytes).kept) {
    const x = p + 46 + dir.readUInt16LE(p + 28);
    let number = null;
    if (taker.take(p, p + 46, x))
      try {
        checkEntryAt(dir, p, dir, x, x + dir.readUInt16LE(p + 30));
        number = Number(dir.toString("latin1", p + 46, x).match(/(\d+)\.wem$/i)[1]);
      } catch {}
    expected.push([p, number]);
  }
  const told = [];
  directoryScan(musicPath.bytes, ".wem")(dir, (p) => told.push([p, null]), (p, number) => told.push([p, number]));
  const numbered = expected.filter(([, n]) => n !== null).length;
  assert.ok(numbered > 300 && numbered < expected.length - 300, `a mix: ${numbered} of ${expected.length}`);
  assert.deepEqual(told, expected);
  // And the directory read so is the one read in script, failing the same way.
  const plain = Object.assign((name) => musicPath(name), { bytes: (d, s, e) => musicPath.bytes(d, s, e) });
  const outcome = (filter) => {
    try {
      return [...parseCentralDirectory(dir, filter, RECORDINGS).entries()];
    } catch (error) {
      return error.message;
    }
  };
  assert.deepEqual(outcome(musicPath), outcome(plain));
});
