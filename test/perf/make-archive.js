// Writes a made-up Data.p4k to index, time and open in the players where the
// game's own archive is not at hand.
//
//   node test/perf/make-archive.js <folder>            shaped like the game's: about 1.1 GB
//   node test/perf/make-archive.js <folder> --small    10 MB, with two recordings that really play
//   node test/perf/make-archive.js <folder> --entries 300000
//
// <folder> gets Data.p4k and build_manifest.id, as an install's folder has
// them; name it LIVE or PTU and the players call the build that. Nothing is
// ever written over: a folder that already holds either file is refused, so
// that a real install cannot be lost to this. Keep the folder out of the
// checkout, or under a name .gitignore passes over.
//
// The game's shape is what an index's time depends on:
//
//   - 1.2 million entries (--entries), four in ten of them a recording named
//     by its number, each with a directory record as long as the game's. The
//     directory is then about 330 MB, and reading, hashing and going through
//     it are a large part of opening the archive. An archive with a small
//     directory hides those costs entirely.
//   - 1,200 game-audio XML files written next to one another, packed, half of
//     them encrypted, one in forty mentioning music.
//   - One music soundbank whose event plays 300 recordings, and 800 other
//     soundbanks, each holding a recording of its own.
//   - The 300 recordings, 2 MB each, among the game's other ones, their audio
//     beginning 20 to 50 KB in, as a seek table and codebooks put it. They
//     have a recording's structure and no audio: they index, and do not play.
//
// The game's music is some 1,700 recordings, each read once when indexed:
// that stage takes five or six times as long on the game's archive as on
// this one.
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { p4kPieces } from "../helpers/p4k-builder.js";
import { PATHS, themeBank, triggers } from "../helpers/music-archive.js";
import { bank } from "../helpers/bank-builder.js";
import { chunk } from "../helpers/fake-wem.js";
import { MB, fillerName, random } from "./common.js";

// A recording with the layout of Wwise Vorbis: `before` bytes of tables ahead
// of `audio` in its data chunk.
function vorbisLike(before, audio) {
  const fmt = Buffer.alloc(66);
  fmt.writeUInt16LE(0xffff, 0);
  fmt.writeUInt16LE(2, 2);
  fmt.writeUInt32LE(48000, 4);
  fmt.writeUInt32LE(48000 * 110, 24);
  fmt.writeUInt32LE(before, 44);
  const body = Buffer.concat([chunk("fmt ", fmt), chunk("data", Buffer.concat([Buffer.alloc(before, 0x11), audio]))]);
  const head = Buffer.alloc(12);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length + 4, 4);
  head.write("WAVE", 8, "latin1");
  return Buffer.concat([head, body]);
}

// A recording the decoder plays: six seconds of a tone, as 16-bit PCM.
function tone(hz, { seconds = 6, rate = 48000, channels = 2 } = {}) {
  const frames = seconds * rate,
    data = Buffer.alloc(frames * channels * 2);
  for (let i = 0; i < frames; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 9000 * Math.min(1, i / 4000, (frames - i) / 4000));
    for (let c = 0; c < channels; c++) data.writeInt16LE(v, (i * channels + c) * 2);
  }
  const head = Buffer.alloc(44);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8, "latin1");
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(channels, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * channels * 2, 28);
  head.writeUInt16LE(channels * 2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36, "latin1");
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

function* small() {
  for (let i = 0; i < 20000; i++)
    yield { name: `Data/Objects/Spaceships/Ships/AEGS/part_${i}.cgf`, data: Buffer.alloc(8, i & 255) };
  yield { name: PATHS.xml, data: triggers, zstd: true, encrypted: true };
  for (let i = 0; i < 300; i++)
    yield {
      name: `Data/Libs/GameAudio/SC_Ship_${i}.xml`, zstd: true, encrypted: i % 2 === 0,
      data: Buffer.from(`<ATLConfig><ATLTrigger atl_name="Ship_${i}"><WwiseEvent wwise_name="Play_Ship_${i}"/></ATLTrigger></ATLConfig>`),
    };
  yield { name: PATHS.bank, data: themeBank([{ media: 123, stream: 2 }, { media: 124, stream: 2 }]), zstd: true };
  for (let i = 0; i < 400; i++)
    yield { name: `Data/Sounds/wwise/SFX_Ship_${i}.bnk`, data: bank({ media: [[5000 + i, Buffer.alloc(256, 1)]] }), room: 200 };
  yield { name: PATHS.wem(123), data: tone(440), room: 3000 };
  for (let i = 0; i < 2000; i++) yield { name: PATHS.wem(900000 + i), data: Buffer.alloc(64, 3) };
  yield { name: PATHS.wem(124), data: tone(660), room: 4000 };
}

const RECORDINGS = 300;
function* audio(rand) {
  yield { name: PATHS.xml, data: triggers, zstd: true, encrypted: true };
  for (let i = 0; i < 1200; i++) {
    let text = "<ATLConfig>";
    for (let k = 0, rows = 30 + Math.floor(rand() * 300); k < rows; k++)
      text += `<ATLTrigger atl_name="${i % 40 === 0 ? "Play_Music_" : "Play_Ship_"}${i}_${k}"><WwiseEvent wwise_name="Play_SFX_${i}_${k}"/></ATLTrigger>`;
    yield { name: `Data/Libs/GameAudio/SC_Ship_${i}.xml`, data: Buffer.from(text + "</ATLConfig>"), zstd: true, encrypted: i % 2 === 0 };
  }
  yield {
    name: PATHS.bank, zstd: true,
    data: themeBank(Array.from({ length: RECORDINGS }, (_, i) => ({ media: 1000 + i, stream: 2 }))),
  };
  const embedded = Buffer.alloc(100 * 1024, 7);
  for (let i = 0; i < 800; i++)
    yield { name: `Data/Sounds/wwise/SFX_Ship_${i}.bnk`, data: bank({ media: [[50000 + i, embedded]] }), room: 500 + (i % 3000) };
  const sound = Buffer.alloc(2 * MB, 0x55);
  for (let i = 0; i < RECORDINGS; i++) {
    // The game's other recordings lie between the music's.
    for (let k = 0; k < 60; k++) yield { name: PATHS.wem(900000 + i * 100 + k), data: Buffer.alloc(64, 3) };
    yield { name: PATHS.wem(1000 + i), data: vorbisLike(20000 + Math.floor(rand() * 30000), sound), room: 100 + Math.floor(rand() * 3900) };
  }
}
// The audio in the middle of everything else the game has.
const AUDIO = 1 + 1200 + 1 + 800 + RECORDINGS * 61;
function* gameShaped(entries) {
  const rand = random(4242),
    rest = Math.max(0, entries - AUDIO),
    nothing = Buffer.alloc(8, 9);
  for (let i = 0; i < rest >> 1; i++) yield { name: fillerName(i, rand), data: nothing };
  yield* audio(rand);
  for (let i = rest >> 1; i < rest; i++) yield { name: fillerName(i, rand), data: nothing };
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { small: { type: "boolean" }, entries: { type: "string", default: "1200000" } },
});
if (positionals.length !== 1) {
  console.error("usage: node test/perf/make-archive.js <folder> [--small] [--entries <count>]");
  process.exit(2);
}
const folder = path.resolve(positionals[0]),
  archive = path.join(folder, "Data.p4k"),
  manifest = path.join(folder, "build_manifest.id");
for (const file of [archive, manifest])
  if (fs.existsSync(file)) {
    console.error(file + " is already there, and nothing is written over.");
    process.exit(1);
  }
fs.mkdirSync(folder, { recursive: true });

let entries = 0;
function* counted(files) {
  for (const file of files) {
    entries++;
    yield file;
  }
}
// "wx": should the file have appeared since, it is still not written over.
const fd = fs.openSync(archive, "wx");
let size = 0;
try {
  let held = [],
    holding = 0;
  const flush = () => {
    if (holding) fs.writeFileSync(fd, Buffer.concat(held));
    held = [];
    holding = 0;
  };
  // A directory record as long as the game's (p4k-builder.js `spare`).
  const pieces = p4kPieces(counted(values.small ? small() : gameShaped(Number(values.entries))), { spare: 136 });
  for (const piece of pieces) {
    held.push(piece);
    holding += piece.length;
    size += piece.length;
    if (holding >= 16 * MB) flush();
  }
  flush();
} finally {
  fs.closeSync(fd);
}
fs.writeFileSync(manifest, JSON.stringify({ Data: { Version: "9.9.901.1", BuildId: values.small ? "made-up-small" : "made-up-game-shaped" } }),
  { flag: "wx" });
console.log(`${archive}: ${entries.toLocaleString("en")} entries, ${(size / MB).toFixed(size < 100 * MB ? 1 : 0)} MB`);
