import test from "node:test";
import assert from "node:assert/strict";
import { nameTest } from "../../../extractor/name-test.ts";
import { musicPath } from "../../../extractor/archive.ts";
import { parseCentralDirectory } from "../../../extractor/central-directory.ts";
import { archiveFilter } from "../../../extractor/cli-options.ts";

// The music's names as the index told them before the test was made of words.
const original = /wwise|music|gameaudio|\.ogg|soundbank|jukebox|soundtrack|\.(?:bnk|wem)$/i;

// The name as the archive's directory holds it, and as the index reads it.
const bytesOf = (name) => Buffer.from(name.replaceAll("/", "\\"), "utf8");
const agree = (filter, name) => {
  const bytes = bytesOf(name);
  if (filter === musicPath) assert.equal(filter(name), original.test(name), "as before: " + JSON.stringify(name));
  assert.equal(filter.bytes(bytes, 0, bytes.length), filter(name), JSON.stringify(name));
  // And anywhere inside a larger buffer, as a name lies in the directory.
  const inside = Buffer.concat([Buffer.from("wwise.bnk"), bytes, Buffer.from(".wem music")]);
  assert.equal(filter.bytes(inside, 9, 9 + bytes.length), filter(name), "inside: " + JSON.stringify(name));
  return filter(name);
};

test("the music's names are told as bytes exactly as they are as strings", () => {
  const kept = [
    "Data/Sounds/wwise/Media/123.wem", "Data/Sounds/WWISE/x.bin", "Data/Libs/GameAudio/Music.xml",
    "a/MUSIC", "music", "xMuSiCx", "Data/gameAudio/x", "mods/JukeboxMusic/a.ogg", "a.OGG", "a.ogg.bak",
    "SoundBank.dat", "soundTRACK/1", "x/jukebox", "a.bnk", "A.BNK", "a.WeM", ".wem", "Init.bnk",
    "soundsoundbank", "sosoundtrack", "wwwwise", "mmusic", "gamegameaudio", "jujukebox", "..ogg",
  ];
  const dropped = [
    "", "a", "abc", "Data/Objects/ship.cgf", "wwis", "wwisx", "musi", "mus/ic", "game/audio", "gameaudi",
    "a.og", "a.ogx", "aogg", "soundban", "sound/bank", "jukebo", "soundtrac", "a.bnk.bak", "a.wemx",
    "abnk", "awem", "a.bn", "bnk", "wem", "w.e.m", "sound", "soundbamk", "soundtrank",
    // Characters that look or fold like the letters, but are not them.
    "JUKEBOX", "ſoundbank", "musıc", "MUSİC", "ｍｕｓｉｃ", "músic", "a.bnK",
    "wwiſe", "a․ogg",
  ];
  for (const name of kept) assert.equal(agree(musicPath, name), true, name);
  for (const name of dropped) assert.equal(agree(musicPath, name), false, name);
  // Non-ASCII around a word does not hide it.
  for (const name of ["Müsic/musicé", "\u{1F3B5}wwise\u{1F3B5}", "données/a.wem", "é.bnk"])
    assert.equal(agree(musicPath, name), true, name);
});

test("random names, and random bytes that are no text at all, are told the same both ways", () => {
  let seed = 31337;
  const rand = (n) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % n;
  const pieces = ["wwise", "music", "gameaudio", ".ogg", "soundbank", "jukebox", "soundtrack", ".bnk", ".wem",
    "sound", "wwi", "mus", "game", "audio", "juke", "box", "track", "bank", ".", "/", "\\", "_", "0", "7",
    "s", "m", "g", "w", "j", "o", "e", "Data", "Sounds", "Media", "é", "K", "ſ", "ı", "\u{1F3B5}"];
  const mixed = (text) => [...text].map((c) => (rand(3) ? c : rand(2) ? c.toUpperCase() : c.toLowerCase())).join("");
  let kept = 0;
  for (let round = 0; round < 40000; round++) {
    let name = "";
    for (let k = rand(9); k > 0; k--) name += mixed(pieces[rand(pieces.length)]);
    // Now and then a word with one letter knocked out or changed.
    if (rand(5) === 0 && name.length > 2) {
      const at = rand(name.length);
      name = name.slice(0, at) + (rand(2) ? "" : "x") + name.slice(at + 1);
    }
    if (agree(musicPath, name)) kept++;
  }
  assert.ok(kept > 5000 && kept < 35000, kept + " of 40000 kept: both answers were exercised");

  // Bytes of every kind, which the index decodes with replacement characters.
  for (let round = 0; round < 20000; round++) {
    const bytes = Buffer.alloc(rand(40));
    for (let i = 0; i < bytes.length; i++)
      bytes[i] = rand(4) ? "wiseMUSICgameaudio.OGGsoundbankJUKEBOXtrackBNKwem\\/".charCodeAt(rand(49)) : rand(256);
    const name = bytes.toString("utf8").replaceAll("\\", "/");
    assert.equal(musicPath.bytes(bytes, 0, bytes.length), original.test(name), bytes.toString("hex"));
    assert.equal(musicPath(name), original.test(name), bytes.toString("hex"));
  }
});

test("words that overlap, repeat or hold punctuation are found wherever they are", () => {
  const filter = nameTest({ within: ["abab", "bc", "a+b", "x.y", "(z)", "aab", "C-D"], ending: ["end", ".e[x]"] });
  const cases = {
    abab: true, ababab: true, xababx: true, aba: false, abaab: true, aabab: true, ABAB: true, aBaB: true,
    bc: true, abc: true, b: false, c: false, "b/c": false,
    "a+b": true, "A+B": true, aab: true, ab: false, "a++b": false,
    "x.y": true, "X.Y": true, xzy: false, "x/y": false,
    "(z)": true, z: false, "(Z)": true,
    "c-d": true, "C-D": true, cd: false,
    end: true, "the END": true, ends: false, "end.": false, en: false,
    "f.e[x]": true, "f.E[X]": true, "f.ex": false, "f.e[x]z": false,
    aaab: true, aaaaab: true, aaaa: false, ababc: true, "": false,
  };
  for (const [name, expected] of Object.entries(cases)) assert.equal(agree(filter, name), expected, name);
  // The same exhaustively, over every short name of a small alphabet.
  const letters = ["a", "b", "c", "A", ".", "+", "x", "y"];
  const all = (length) => (length ? all(length - 1).flatMap((name) => letters.map((c) => name + c)) : [""]);
  for (const name of all(5)) agree(filter, name);
});

test("a test with no words keeps nothing, and words must be plain ASCII", () => {
  const none = nameTest({});
  for (const name of ["", "a", "music"]) assert.equal(agree(none, name), false);
  assert.equal(agree(nameTest({ ending: ["x"] }), "abx"), true);
  assert.equal(agree(nameTest({ ending: ["x"] }), "xab"), false);
  assert.equal(agree(nameTest({ within: ["x"] }), "abX"), true);
  assert.throws(() => nameTest({ within: ["musïc"] }), /ASCII/);
  assert.throws(() => nameTest({ ending: [""] }), /not empty/);
});

// A central directory record of a name, as test/unit/extractor/central-directory.test.js makes them.
function record(name) {
  const bytes = Buffer.alloc(46), nameBytes = Buffer.from(name);
  bytes.writeUInt32LE(0x02014b50);
  bytes.writeUInt32LE(1, 20);
  bytes.writeUInt32LE(1, 24);
  bytes.writeUInt16LE(nameBytes.length, 28);
  return Buffer.concat([bytes, nameBytes]);
}

test("a directory read through the byte test is the directory read without it", () => {
  const names = ["Data\\Sounds\\wwise\\a.bnk", "Data\\Objects\\ship.cgf", "Data\\Libs\\GameAudio\\Music.xml",
    "Data\\Sounds\\wwise\\Media\\", "Data\\Textures\\music_hall.dds", "Data\\x.WEM", "Data\\y.wem.bak", "Data\\Game2.dcb"];
  const dir = Buffer.concat(names.map(record));
  const seen = [];
  const plain = (name) => (seen.push(name), musicPath(name));
  const through = parseCentralDirectory(dir, musicPath);
  assert.deepEqual(through, parseCentralDirectory(dir, plain));
  assert.deepEqual([...through.keys()],
    ["Data/Sounds/wwise/a.bnk", "Data/Libs/GameAudio/Music.xml", "Data/Textures/music_hall.dds", "Data/x.WEM"]);
  assert.equal(seen.length, names.length, "without a byte test every name is made and asked about");

  // With one, only names it lets through are made into strings; the filter
  // still has the last word on those.
  const asked = [];
  const strict = (name) => (asked.push(name), name.endsWith(".bnk"));
  strict.bytes = musicPath.bytes;
  assert.deepEqual([...parseCentralDirectory(dir, strict).keys()], ["Data/Sounds/wwise/a.bnk"]);
  assert.deepEqual(asked, ["Data/Sounds/wwise/a.bnk", "Data/Libs/GameAudio/Music.xml", "Data/Sounds/wwise/Media/",
    "Data/Textures/music_hall.dds", "Data/x.WEM"]);
  // A name the byte test turns away is not even checked for being unsafe.
  const unsafe = Buffer.concat([record("..\\escape.txt"), record("Data\\a.bnk")]);
  assert.deepEqual([...parseCentralDirectory(unsafe, musicPath).keys()], ["Data/a.bnk"]);
  assert.throws(() => parseCentralDirectory(record("..\\music.bnk"), musicPath), /Invalid archive path/);
});

test("the audio-only archive filter is the music test itself; the research one reads more", () => {
  assert.equal(archiveFilter(true), musicPath);
  const research = archiveFilter(false);
  assert.equal(research.bytes, undefined, "it keeps names the music's byte test would turn away");
  const dir = Buffer.concat(["Data\\Game2.dcb", "Data\\Scripts\\x.lua", "Data\\a.wem", "Data\\b.cgf"].map(record));
  assert.deepEqual([...parseCentralDirectory(dir, research).keys()], ["Data/Game2.dcb", "Data/Scripts/x.lua", "Data/a.wem"]);
  assert.deepEqual([...parseCentralDirectory(dir, archiveFilter(true)).keys()], ["Data/a.wem"]);
});
