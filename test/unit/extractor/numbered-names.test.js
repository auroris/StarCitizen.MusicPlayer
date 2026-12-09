import test from "node:test";
import assert from "node:assert/strict";
import { parseCentralDirectory } from "../../../extractor/central-directory.ts";
import { numberedNames } from "../../../extractor/numbered-names.ts";
import { RECORDINGS, musicPath } from "../../../extractor/archive-entry.ts";
import { discover } from "../../helpers/steps.js";

// A central directory record: `name` as the archive writes it (a string, or
// bytes that are no text at all), and whatever tells its entry from another's.
function record(name, { crc = 0, size = 1, packed = 1, header = 0, extra = Buffer.alloc(0) } = {}) {
  const bytes = Buffer.alloc(46),
    nameBytes = Buffer.isBuffer(name) ? name : Buffer.from(name);
  bytes.writeUInt32LE(0x02014b50);
  bytes.writeUInt32LE(crc, 16);
  bytes.writeUInt32LE(packed, 20);
  bytes.writeUInt32LE(size, 24);
  bytes.writeUInt16LE(nameBytes.length, 28);
  bytes.writeUInt16LE(extra.length, 30);
  bytes.writeUInt32LE(header, 42);
  return Buffer.concat([bytes, nameBytes, extra]);
}
// A directory of `names`, each record's entry telling which record it was.
const directory = (names) => Buffer.concat(names.map((name, i) => record(name, { crc: i + 1, header: 1000 * i })));

// The directory read with its numbered names kept by number, and read plainly.
const both = (dir) => [parseCentralDirectory(dir, musicPath, RECORDINGS), parseCentralDirectory(dir, musicPath)];

// Everything a reader can ask of the two, asked of both.
function same(lean, plain, probes = []) {
  assert.equal(plain.numbered, undefined);
  assert.ok(lean.numbered, "kept by number");
  assert.deepEqual([...lean.entries()], [...plain.entries()]);
  assert.deepEqual([...lean], [...plain]);
  assert.deepEqual([...lean.keys()], [...plain.keys()]);
  assert.deepEqual([...lean.values()], [...plain.values()]);
  assert.equal(lean.size, plain.size);
  for (const name of [...plain.keys(), ...probes]) {
    assert.equal(lean.has(name), plain.has(name), "has " + JSON.stringify(name));
    assert.deepEqual(lean.get(name), plain.get(name), "get " + JSON.stringify(name));
  }
  assert.equal(lean.named.size + lean.numbered.size, plain.size);
}

const MEDIA = "Data\\Sounds\\wwise\\Media\\";

test("a directory whose recordings are kept by number reads as the Map of every name", async () => {
  const names = [
    MEDIA + "123.wem",
    "Data\\Sounds\\wwise\\a.bnk",
    "Data\\Sounds\\wwise\\English(US)\\123.wem",
    "7.wem",
    "Data\\0.wem",
    "Data\\00.wem",
    "Data\\0123.wem",
    "Data\\4294967295.wem",
    "Data\\4294967296.wem",
    "Data\\12345678901.wem",
    "Data\\x123.wem",
    "Data\\123.WEM",
    "Data\\124.Wem",
    "Data\\wwise\\123.wem.bak",
    "Data\\.wem",
    "Data\\\\5.wem",
    "données\\7.wem",
    Buffer.concat([Buffer.from([0xff, 0xc3]), Buffer.from("\\8.wem")]),
    "Data/Sounds/wwise/Media/9.wem",
    "Data\\Objects\\ship.cgf",
    "Data\\Objects\\55.wem",
    MEDIA,
    "Data\\Libs\\GameAudio\\Music.xml",
    // Names the directory has already: the later record is the name's entry.
    MEDIA + "123.wem",
    "Data/Sounds/wwise/Media/123.wem",
    "Data/Sounds/wwise/a.bnk",
    "Data\\0123.wem",
  ];
  const [lean, plain] = both(directory(names));
  same(lean, plain, [
    "Data/Sounds/wwise/Media/124.wem", "data/sounds/wwise/media/123.wem", MEDIA + "123.wem", "123.wem",
    "Data/Sounds/wwise/Media/123.wemx", "Data/Sounds/wwise/Media/123", "", ".wem", "wem", "1", "Data/4294967297.wem",
    "Data/99999999999.wem", "Data/123.wem", "Data/124.wem", "Data/5.wem", "Data/Sounds/wwise/Media/0123.wem",
    "Data/Sounds/wwise/Media/123.WEM", "Data/Objects/ship.cgf", 123, null, undefined,
  ]);
  // Which names were made, and which only numbered.
  assert.deepEqual([...lean.named.keys()], [
    "Data/Sounds/wwise/a.bnk", "Data/00.wem", "Data/0123.wem", "Data/4294967296.wem", "Data/12345678901.wem",
    "Data/x123.wem", "Data/wwise/123.wem.bak", "Data/.wem", "Data/Libs/GameAudio/Music.xml",
  ]);
  assert.equal(lean.numbered.size, 12);
  // A number's names, in the directory's order, each once.
  assert.deepEqual(lean.numbered.names("123"),
    ["Data/Sounds/wwise/Media/123.wem", "Data/Sounds/wwise/English(US)/123.wem", "Data/123.WEM"]);
  assert.deepEqual(lean.numbered.names("7"), ["7.wem", "données/7.wem"]);
  assert.deepEqual(lean.numbered.names("8"), ["\ufffd\ufffd/8.wem"]);
  assert.deepEqual(lean.numbered.names("5"), ["Data//5.wem"]);
  assert.deepEqual(lean.numbered.names("0"), ["Data/0.wem"]);
  assert.deepEqual(lean.numbered.names("4294967295"), ["Data/4294967295.wem"]);
  // Only a number spelled as one is a stem of theirs.
  for (const stem of ["0123", "00", "4294967296", "12345678901", "x123", "", "12a", "1e2", " 7", "-7", 123, null, undefined])
    assert.deepEqual(lean.numbered.names(stem), [], JSON.stringify(stem));
  // The later record of a name met twice, at the first one's place.
  assert.equal(lean.get("Data/Sounds/wwise/Media/123.wem").crc, 25);
  assert.equal([...lean.keys()][0], "Data/Sounds/wwise/Media/123.wem");
});

test("no name is made of a numbered record, and the filter is not asked about it", async () => {
  const asked = [];
  const filter = (name) => (asked.push(name), musicPath(name));
  filter.bytes = musicPath.bytes;
  const dir = directory([MEDIA + "1.wem", "Data\\Sounds\\wwise\\a.bnk", MEDIA + "2.wem", "Data\\ship.cgf", "Data\\03.wem"]);
  const files = parseCentralDirectory(dir, filter, RECORDINGS);
  assert.deepEqual(asked, ["Data/Sounds/wwise/a.bnk", "Data/03.wem"]);
  assert.deepEqual([...files.keys()], [
    "Data/Sounds/wwise/Media/1.wem", "Data/Sounds/wwise/a.bnk", "Data/Sounds/wwise/Media/2.wem", "Data/03.wem",
  ]);
  assert.deepEqual(asked.length, 2, "nor when their names are made later");
  // Kept by number only where a byte test can keep a name unmade, and only
  // when asked to.
  assert.equal(parseCentralDirectory(dir, (name) => musicPath(name), RECORDINGS).numbered, undefined);
  assert.equal(parseCentralDirectory(dir, musicPath).numbered, undefined);
  assert.equal(parseCentralDirectory(dir, musicPath, {}).numbered, undefined);
});

test("a numbered name that could escape the destination fails the directory as any other does", async () => {
  for (const name of ["/1.wem", "\\1.wem", "C:\\1.wem", "a:b\\1.wem", "a\\..\\1.wem", "..\\1.wem", "a\\.\\1.wem", ".\\1.wem", "a/../1.wem"])
    for (const options of [RECORDINGS, undefined])
      assert.throws(() => parseCentralDirectory(record(name), musicPath, options), /Invalid archive path/, name);
  // Dots that are not a part of their own are no harm.
  const [lean, plain] = both(directory(["a\\..b\\1.wem", "a\\b..\\2.wem", "...\\3.wem", ".a\\4.wem", "a.\\.b\\5.wem"]));
  same(lean, plain);
  assert.equal(lean.numbered.size, 5);
});

test("a numbered record that cannot be read fails the directory, though nothing is made of it", async () => {
  const max = 0xffffffff;
  const zip64 = Buffer.alloc(28);
  zip64.writeUInt16LE(1);
  zip64.writeUInt16LE(24, 2);
  zip64.writeBigUInt64LE(2n ** 33n, 4);
  zip64.writeBigUInt64LE(5n, 12);
  zip64.writeBigUInt64LE(2n ** 40n, 20);
  for (const options of [RECORDINGS, undefined]) {
    assert.throws(() => parseCentralDirectory(record("a\\1.wem", { size: max }), musicPath, options), /Incomplete ZIP64 field/);
    assert.throws(() => parseCentralDirectory(record("a\\1.wem", { extra: Buffer.from([1, 0, 9, 0, 0]) }), musicPath, options),
      /Invalid ZIP extra fields/);
    const files = parseCentralDirectory(record("a\\1.wem", { size: max, packed: max, header: max, extra: zip64 }), musicPath, options);
    assert.deepEqual(files.get("a/1.wem"), { size: 2 ** 33, packed: 5, header: 2 ** 40, encrypted: false, method: 0, crc: 0 });
  }
});

test("thousands of numbered names, and thousands of one number, are all found", async () => {
  const names = [];
  for (let i = 0; i < 3000; i++) names.push(MEDIA + (i * 2654435761 % 4294967296) + ".wem");
  for (let i = 0; i < 2000; i++) names.push("Data\\Sounds\\wwise\\Lang" + i + "\\5.wem");
  names.push("Data\\Sounds\\wwise\\Media\\5.wem", "Data\\Sounds\\wwise\\Lang7\\5.wem");
  const [lean, plain] = both(directory(names));
  same(lean, plain);
  assert.equal(lean.numbered.size, 5001);
  const fives = lean.numbered.names("5");
  assert.equal(fives.length, 2001);
  assert.deepEqual([fives[0], fives[7], fives.at(-1)],
    ["Data/Sounds/wwise/Lang0/5.wem", "Data/Sounds/wwise/Lang7/5.wem", "Data/Sounds/wwise/Media/5.wem"]);
  assert.equal(lean.get("Data/Sounds/wwise/Lang7/5.wem").crc, names.length, "the later record of the two");
});

test("numbers chosen to crowd a hash table are found as soon as any others", async () => {
  // Multiples of the inverse of a multiplier a table might spread numbers
  // with (0x9e3779b1, mod 2^32): spread by it they are 0, 1, 2, ... and fill
  // one corner of the table. An archive's maker may number its files so.
  let inverse = 1;
  for (let step = 0; step < 6; step++) inverse = Math.imul(inverse, 2 - Math.imul(0x9e3779b1, inverse));
  assert.equal(Math.imul(inverse, 0x9e3779b1), 1);
  const COUNT = 65536;
  const crowded = Array.from({ length: COUNT }, (_, j) => Math.imul(j, inverse) >>> 0),
    spread = Array.from({ length: COUNT }, (_, j) => Math.imul(j, 2654435761) >>> 0);
  const first = (numbers) => {
    const files = parseCentralDirectory(directory(numbers.map((n) => MEDIA + n + ".wem")), musicPath, RECORDINGS);
    const from = performance.now();
    // The first look-up is the one that puts the numbers in order.
    assert.deepEqual(files.numbered.names(String(numbers[COUNT - 1])), ["Data/Sounds/wwise/Media/" + numbers[COUNT - 1] + ".wem"]);
    const took = performance.now() - from;
    for (let j = 0; j < COUNT; j += 257) assert.equal(files.get("Data/Sounds/wwise/Media/" + numbers[j] + ".wem").crc, j + 1);
    assert.equal(files.numbered.size, COUNT);
    return took;
  };
  const usual = first(spread),
    worst = first(crowded);
  assert.ok(worst < usual * 10 + 100, `crowded numbers took ${worst.toFixed(0)} ms where others took ${usual.toFixed(0)} ms`);
});

test("asking about numbers nothing has finds nothing, however many are asked about", async () => {
  const files = parseCentralDirectory(directory([MEDIA + "1.wem", "Data\\Sounds\\wwise\\a.bnk"]), musicPath, RECORDINGS);
  for (let n = 2; n < 20000; n++) {
    assert.equal(files.has("x/" + n + ".wem"), false);
    assert.deepEqual(files.numbered.names(String(n)), []);
  }
  assert.equal(files.get("x/1.wem"), undefined);
  assert.equal(files.has("Data/Sounds/wwise/Media/1.wem"), true);
  assert.equal(files.size, 2);
});

test("an ending that could not end a name is refused", async () => {
  const dir = directory([MEDIA + "1.wem"]);
  for (const ending of ["", "é", "a/b", "a\\b", "a:b", " wem", "wem\n"])
    assert.throws(() => parseCentralDirectory(dir, musicPath, { numbered: ending || " " }), /ASCII/, JSON.stringify(ending));
  assert.throws(() => numberedNames(dir, "", {}), /ASCII/);
  // Any other is one: the names here end in ".WEM" as far as case goes.
  assert.equal(parseCentralDirectory(dir, musicPath, { numbered: ".WeM" }).numbered.size, 1);
  assert.equal(parseCentralDirectory(dir, musicPath, { numbered: ".bnk" }).numbered.size, 0);
});

// An archive of nothing but a directory, for discovery: none of these names
// is a file it reads.
const unread = (files) => ({ files, read: (name) => assert.fail("read " + name) });

test("discovery finds the same recordings where their names were never gone through", async () => {
  const names = [
    "Data\\Sounds\\wwise\\English(US)\\10.wem", MEDIA + "10.wem", "Data\\Sounds\\wwise\\Other\\10.wem",
    "Data\\Sounds\\wwise\\A\\11.wem", "Data\\Sounds\\wwise\\B\\11.wem",
    "Data\\Sounds\\wwise\\MEDIA\\12.wem", "Data\\Sounds\\wwise\\media\\12.WEM", "Data\\Sounds\\wwise\\Z\\12.wem",
    "Data\\Sounds\\wwise\\Media2\\13.wem", "Data\\Sounds\\wwise\\XMedia\\13.wem", "Media\\14.wem", "a\\Media\\14.wem",
    "Data\\Sounds\\wwise\\Media\\015.wem", "Data\\Sounds\\wwise\\A\\015.wem", "Data\\Sounds\\wwise\\Media\\theme.wem",
    "Data\\Sounds\\wwise\\MUS_Test.bnk", "Data\\Sounds\\wwise\\SFX.bnk", "mods\\JukeboxMusic\\Anthem.ogg",
  ];
  const [lean, plain] = both(directory(names));
  const [a, b] = [await discover(unread(lean)), await discover(unread(plain))];
  const { wem: found, ...rest } = a,
    { wem: expected, ...plainRest } = b;
  assert.deepEqual(rest, plainRest);
  assert.equal(rest.externalRecordings, 15);
  for (const id of ["10", "11", "12", "13", "14", "15", "015", "theme", "16", "", "010"]) {
    assert.equal(found.has(id), expected.has(id), id);
    assert.equal(found.get(id), expected.get(id), id);
  }
  assert.deepEqual(["10", "11", "12", "13", "14", "015"].map((id) => found.get(id)), [
    "Data/Sounds/wwise/Media/10.wem", "Data/Sounds/wwise/A/11.wem", "Data/Sounds/wwise/media/12.WEM",
    "Data/Sounds/wwise/Media2/13.wem", "a/Media/14.wem", "Data/Sounds/wwise/Media/015.wem",
  ]);
});

test("random directories read both ways say the same, to a reader and to discovery", async () => {
  // The high bits of each step: the low ones of such a generator repeat.
  let seed = 20260612;
  const rand = (n) => Math.floor(((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32) * n);
  const pick = (list) => list[rand(list.length)];
  const folders = ["Data", "Sounds", "wwise", "Media", "media", "MEDIA", "English(US)", "é", ".x", "x.", "music", "a b", ""];
  const stems = ["0", "1", "7", "123", "4294967295", "4294967296", "007", "12345678901", "theme", "1a", "a1", ""];
  const endings = [".wem", ".WEM", ".Wem", ".wem", ".wem", ".bnk", ".wem.bak", ".ogg", ".cgf", ""];
  // Names no directory may hold: one in four directories has one somewhere.
  const unsafe = ["\\1.wem", "/2.wem", "a\\..\\3.wem", ".\\4.wem", "C:\\5.wem", "a\\.\\music.bnk", "..\\music.ogg", "a/b:c/6.wem"];
  let numbered = 0,
    refused = 0;
  for (let round = 0; round < 400; round++) {
    const names = [];
    for (let k = 4 + rand(40); k > 0; k--) {
      let name = "";
      // A folder with no name is none at the start: that would be a slash.
      for (let depth = rand(4); depth > 0; depth--) name += (pick(folders) || (name ? "" : "Data")) + (rand(4) ? "\\" : "/");
      names.push(name + pick(stems) + pick(endings));
    }
    // Now and then the same name again, to be the later record of it.
    for (let k = rand(6); k > 0; k--) names.push(pick(names));
    if (rand(4) === 0) names.splice(rand(names.length), 0, pick(unsafe));
    const dir = directory(names);
    let plain;
    try {
      plain = parseCentralDirectory(dir, musicPath);
    } catch (error) {
      // Refused either way, and for the same reason.
      assert.throws(() => parseCentralDirectory(dir, musicPath, RECORDINGS), { message: error.message }, JSON.stringify(names));
      refused++;
      continue;
    }
    const lean = parseCentralDirectory(dir, musicPath, RECORDINGS);
    const ids = [...new Set([...stems, ...plain.keys()].map((name) => name.slice(name.lastIndexOf("/") + 1).split(".")[0]))];
    same(lean, plain, [...ids.map((id) => "Data/" + id + ".wem"), ...names]);
    numbered += lean.numbered.size;
    const [a, b] = [await discover(unread(lean)), await discover(unread(plain))];
    const { wem: found, ...rest } = a,
      { wem: expected, ...plainRest } = b;
    assert.deepEqual(rest, plainRest);
    for (const id of ids) {
      assert.equal(found.has(id), expected.has(id), JSON.stringify([id, names]));
      assert.equal(found.get(id), expected.get(id), JSON.stringify([id, names]));
    }
  }
  assert.ok(numbered > 1000, numbered + " names were kept by number");
  assert.ok(refused > 40 && refused < 200, refused + " of 400 directories were refused");
});
