import test from "node:test";
import assert from "node:assert/strict";
import { indexRecordings } from "./helpers/steps.js";
import { chunk, recording } from "./helpers/fake-wem.js";

// An archive that can read part of a file: what it is asked for is listed in
// `asked` ([file, start, length]) and must lie inside the file.
function rangedArchive(files) {
  const asked = [];
  const descriptor = (file) => ({
    offset: 0, packed: files[file].length, size: files[file].length, method: 0, encrypted: false,
  });
  return {
    asked,
    descriptor,
    // Only an entry with nothing in it is read whole: there is no part of it to read.
    read(file) {
      assert.equal(files[file].length, 0, "read all of " + file);
      return files[file];
    },
    peek: (file) => ({
      descriptor: descriptor(file),
      recording: () => ({
        size: files[file].length,
        read(start, length) {
          asked.push([file, start, length]);
          assert.ok(start >= 0 && length > 0 && start + length <= files[file].length, `${file} [${start}, +${length})`);
          return files[file].subarray(start, start + length);
        },
      }),
    }),
  };
}
const wholeArchive = (files) => ({
  read: (file) => files[file],
  descriptor: (file) => ({
    offset: 0, packed: files[file].length, size: files[file].length, method: 0, encrypted: false,
  }),
});

async function index(archive, files) {
  const ids = Object.keys(files).map((name) => name.replace(".wem", ""));
  const { media, entries, skipped } = await indexRecordings(
    archive,
    new Set(ids),
    { wem: new Map(ids.map((id) => [id, id + ".wem"])), embedded: new Map(), standalone: [] },
    () => {},
  );
  return { media, entries, skipped };
}

const riff = (...chunks) => {
  const body = Buffer.concat(chunks), head = Buffer.alloc(12);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length + 4, 4);
  head.write("WAVE", 8, "latin1");
  return Buffer.concat([head, body]);
};
// A Wwise Vorbis recording whose data is `before` bytes of seek table and
// codebooks, then packets of the given payload lengths.
function vorbis(packets, { before = 0, frames = 96000, after = [] } = {}) {
  const fmt = Buffer.alloc(66);
  fmt.writeUInt16LE(0xffff, 0);
  fmt.writeUInt16LE(2, 2);
  fmt.writeUInt32LE(48000, 4);
  fmt.writeUInt32LE(frames, 24);
  fmt.writeUInt32LE(before, 44);
  const data = Buffer.concat([Buffer.alloc(before, 0xee), ...packets.map((size) => {
    const packet = Buffer.alloc(2 + size, 7);
    packet.writeUInt16LE(size);
    return packet;
  })]);
  return riff(chunk("fmt ", fmt), chunk("data", data), ...after);
}
function pcm(data, { format = 1, bits = 16, channels = 2 } = {}) {
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(format, 0);
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(48000, 4);
  fmt.writeUInt16LE(channels * bits / 8, 12);
  fmt.writeUInt16LE(bits, 14);
  return riff(chunk("JUNK", Buffer.from("abc")), chunk("fmt ", fmt), chunk("data", data));
}
const loop = () => {
  const smpl = Buffer.alloc(60);
  smpl.writeUInt32LE(1, 28);
  smpl.writeUInt32LE(1000, 44);
  smpl.writeUInt32LE(47999, 48);
  return chunk("smpl", smpl);
};
const audible = (size, at) => {
  const data = Buffer.alloc(size);
  data[at] = 1;
  return data;
};

// Every shape of recording the index tells apart, and every way one fails.
const recordings = {
  "1.wem": recording(),
  "2.wem": vorbis([126, 90, 3], { before: 300000 }), // first packet far past the first window
  "3.wem": vorbis(Array(30000).fill(1)), // silence: every packet read through
  "4.wem": vorbis([...Array(5000).fill(2), 40, 1]), // sound after a long silence
  "5.wem": vorbis([126], { before: 70000, after: [loop()] }), // loop points after the audio
  "6.wem": vorbis([], { before: 16 }), // no packet at all
  "7.wem": pcm(audible(400000, 399999)), // a sound in the last byte
  "8.wem": pcm(Buffer.alloc(300000)), // PCM silence
  "9.wem": pcm(Buffer.alloc(70000, 0x80), { bits: 8 }), // 8-bit silence
  "10.wem": pcm(audible(200000, 150000), { format: 3, bits: 32 }),
  "11.wem": vorbis([126], { frames: 0 }), // no length
  "12.wem": vorbis([126]).subarray(0, 60), // cut short inside the format chunk
  "13.wem": Buffer.from("OggS and more, not a Wwise recording"),
  "14.wem": Buffer.alloc(0),
  "15.wem": riff(chunk("fmt ", Buffer.from([1]))), // a format chunk of one byte
  "16.wem": pcm(Buffer.alloc(64), { format: 2 }), // ADPCM
  "17.wem": (() => { // more than two channels
    const wide = Buffer.from(vorbis([126]));
    wide.writeUInt16LE(6, 20 + 2);
    wide.writeUInt32LE(0x60f << 12, 20 + 20);
    return wide;
  })(),
};

test("a recording's head says what the whole recording does", async () => {
  const ranged = rangedArchive(recordings);
  const fromHeads = await index(ranged, recordings),
    fromWholes = await index(wholeArchive(recordings), recordings);
  assert.deepEqual(fromHeads, fromWholes);
  assert.deepEqual(Object.keys(fromHeads.media).sort((a, b) => a - b),
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "17"]);
  assert.deepEqual(Object.entries(fromHeads.media).filter(([, m]) => m.silent).map(([id]) => id).sort(),
    ["3", "8", "9"]);
  assert.deepEqual(fromHeads.media["5"].loopingInfo, { start: 1000, end: 48000 });
  assert.equal(fromHeads.media["17"].channelLayout, 0x60f);
  assert.deepEqual(fromHeads.skipped.map(({ reason, count }) => [reason, count]).sort(), [
    ["Incomplete recording", 1],
    ["Missing recording metadata", 1],
    ["Unsupported Wwise recording format", 2],
    ["Unsupported recording header", 2],
  ]);
});

test("a recording with sound in it costs its first window, and one more where its audio starts far in", async () => {
  const ranged = rangedArchive(recordings);
  await index(ranged, recordings);
  const asked = (file) => ranged.asked.filter(([name]) => name === file).map(([, start, length]) => [start, length]);
  assert.deepEqual(asked("1.wem"), [[0, recordings["1.wem"].length]], "a small one fits its window");
  const far = recordings["2.wem"];
  assert.equal(far.length > 300000, true);
  // The headers, then the first packet's length: 8 KB of a 300 KB recording.
  assert.deepEqual(asked("2.wem"), [[0, 4096], [12 + 74 + 8 + 300000, far.length - (12 + 74 + 8 + 300000)]]);
  // Loop points after the audio: the headers, the chunk after it, the first packet.
  assert.equal(asked("5.wem").length, 3);
  // Audio is looked through in steps that double until a sound turns up, so
  // even a recording that has to be read to its end takes few reads.
  assert.deepEqual(asked("7.wem").map(([, length]) => length),
    [4096, 65536, 131072, recordings["7.wem"].length - 4096 - 65536 - 131072]);
  // 90 KB of silent packets: three reads, each starting on a packet.
  assert.deepEqual(asked("3.wem").map(([, length]) => length).slice(0, 2), [4096, 65536]);
  assert.equal(asked("3.wem").length, 3);
  const bytes = (file) => asked(file).reduce((sum, [, length]) => sum + length, 0);
  assert.ok(bytes("4.wem") < 24000, "a sound after silence is found where the silence ends");
  assert.equal(asked("4.wem").length, 2);
});

test("a recording packed, encrypted or empty in the archive is read whole, as before", async () => {
  const wem = recording();
  const reads = [];
  for (const [descriptor, bytes] of [
    [{ method: 100, encrypted: false, packed: 50 }, wem],
    [{ method: 0, encrypted: true, packed: wem.length }, wem],
    [{ method: 0, encrypted: false, packed: 0 }, Buffer.alloc(0)],
  ]) {
    const entry = { offset: 0, size: bytes.length, ...descriptor };
    // Beside it, a recording stored as it is, which is read in part.
    const stored = { offset: 500, size: wem.length, packed: wem.length, method: 0, encrypted: false };
    const archive = {
      read: (file) => (reads.push(file), assert.equal(file, "1.wem"), bytes),
      descriptor: () => assert.fail("located twice"),
      peek: (file) => file === "1.wem"
        ? { descriptor: entry, recording: () => assert.fail("read in part") }
        : { descriptor: stored, recording: () => ({ size: wem.length, read: (start, length) => wem.subarray(start, start + length) }) },
    };
    const { media, entries, skipped } = await indexRecordings(
      archive, new Set(["1", "2"]),
      { wem: new Map([["1", "1.wem"], ["2", "2.wem"]]), embedded: new Map(), standalone: [] }, () => {});
    assert.deepEqual(entries["audio/2.wav"], stored);
    if (bytes.length) assert.deepEqual([Object.keys(media), entries["audio/1.wav"]], [["1", "2"], entry]);
    // The empty one is skipped for the reason it always was.
    else assert.deepEqual([Object.keys(media), skipped.map(({ reason }) => reason)], [["2"], ["Unsupported recording header"]]);
  }
  assert.deepEqual(reads, ["1.wem", "1.wem", "1.wem"]);
});

test("an entry that cannot be read in part at all fails the index, as reading it whole did", async () => {
  // Stored, but said to unpack to more than is stored.
  const archive = {
    read: () => assert.fail("read whole"),
    peek: () => ({
      descriptor: { offset: 0, packed: 10, size: 20, method: 0, encrypted: false },
      recording: () => { throw Error("Incomplete archive entry"); },
    }),
  };
  await assert.rejects(async () => indexRecordings(
    archive, new Set(["1"]), { wem: new Map([["1", "1.wem"]]), embedded: new Map(), standalone: [] }, () => {}),
  /Incomplete archive entry/);
});

test("a bank's embedded recordings and recordings to be copied out are still read whole", async () => {
  const wem = recording();
  const bank = Buffer.concat([Buffer.alloc(10), wem]);
  const reads = [];
  const archive = {
    read: (file) => (reads.push(file), file === "bank" ? bank : wem),
    descriptor: () => ({ offset: 0, packed: 1, size: 1, method: 0 }),
    peek: () => assert.fail("peeked"),
  };
  const sources = {
    wem: new Map([["2", "2.wem"]]),
    embedded: new Map([["1", { file: "bank", start: 10, length: wem.length }]]),
    standalone: [],
  };
  // Embedded: the bank is read once for all it holds.
  const { media } = await indexRecordings(archive, new Set(["1"]), sources, () => {});
  assert.deepEqual([Object.keys(media), reads], [["1"], ["bank"]]);
  // Copied out: the bytes themselves are wanted.
  const written = [];
  await indexRecordings(archive, new Set(["2"]), sources, () => {}, { recording: (id, bytes) => written.push([id, bytes.length]) });
  assert.deepEqual(written, [["2", wem.length]]);
});
