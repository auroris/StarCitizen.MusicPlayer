// The decoder (src/audio/vgmstream.ts) and the web source of bytes for it
// (src/audio/http-recording.ts): whatever a recording is read from, the decoder
// is handed the same { size, read } and asked the same thing.
import test from "node:test";
import assert from "node:assert/strict";
import { vgmstream } from "../../../src/audio/vgmstream.ts";
import { httpRecording, httpSize } from "../../../src/audio/http-recording.ts";
import { recordingReader } from "../../../extractor/archive-entry.ts";

// A stand-in runtime: "decodes" by putting WAV: before the bytes it is given.
function runtimes() {
  const made = [];
  const runtime = () => {
    const files = new Map();
    const one = {
      FS: { writeFile: (name, bytes) => files.set(name, bytes), readFile: (name) => files.get(name) },
      callMain(args) {
        one.args = args;
        const input = files.get("source.wem");
        if (!input.length) return 1;
        files.set("decoded.wav", Uint8Array.from([87, 65, 86, 58, ...input]));
        return 0;
      },
    };
    made.push(one);
    return one;
  };
  return { made, runtime };
}
const text = (bytes) => Buffer.from(bytes).toString("latin1");

test("a recording is decoded whole on a runtime of its own each time", async () => {
  const { made, runtime } = runtimes(),
    decoder = vgmstream(runtime);
  const recording = { size: 5, read: async (start, length) => Buffer.from("abcde").subarray(start, start + length) };
  assert.equal(text((await decoder.decode("a", recording)).wav), "WAV:abcde");
  assert.equal(text((await decoder.decode("a", recording, null)).wav), "WAV:abcde");
  assert.equal(made.length, 2);
  assert.deepEqual(made[0].args, ["-i", "-o", "decoded.wav", "source.wem"]);
  await assert.rejects(decoder.decode("empty", { size: 0, read: () => new Uint8Array(0) }), /could not decode/);
});

test("a recording a browser plays as it is is passed on undecoded, in a buffer of its own", async () => {
  const { made, runtime } = runtimes(),
    bytes = Buffer.from("OggS...");
  const { wav, piece } = await vgmstream(runtime).decode("o", { size: 7, read: () => bytes }, { from: 0, frames: 10 }, true);
  assert.equal(text(wav), "OggS...");
  assert.notEqual(wav.buffer, bytes.buffer);
  assert.equal(piece, undefined);
  assert.equal(made.length, 0);
});

test("a recording that cannot be cut answers a request for a piece with all of it", async () => {
  const { runtime } = runtimes(),
    reads = [];
  const recording = { size: 9, read: (start, length) => (reads.push([start, length]), Buffer.from("not a wem").subarray(start, start + length)) };
  const decoder = vgmstream(runtime);
  const first = await decoder.decode("x", recording, { from: 0, frames: 100 });
  assert.equal(first.piece, undefined);
  assert.equal(text(first.wav), "WAV:not a wem");
  await decoder.decode("x", recording, { from: 100, frames: 100 });
  assert.deepEqual(reads, [[0, 9], [0, 9], [0, 9]], "its head was looked at once; each answer reads it whole");
});

// ── A file on a web server ───────────────────────────────────────────────
function server(body, { ranges = true, status = 200 } = {}) {
  const asked = [];
  const fetch = async (url, options = {}) => {
    asked.push([url, options.method ?? "GET", options.headers?.Range]);
    const range = /^bytes=(\d+)-(\d+)$/.exec(options.headers?.Range ?? "");
    const part = range && ranges;
    const bytes = part ? body.subarray(Number(range[1]), Number(range[2]) + 1) : body;
    return {
      ok: status === 200,
      status: status !== 200 ? status : part ? 206 : 200,
      headers: new Headers({ "Content-Length": String(bytes.length) }),
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    };
  };
  return { asked, fetch };
}

test("a file on a server reads like one in the archive: the ranges asked for and no more", async () => {
  const body = Buffer.from("0123456789abcdef");
  const { asked, fetch } = server(body);
  const http = httpRecording("/data/audio/7.wem", body.length, fetch);
  // The same bytes, in the game's archive, 4 bytes in.
  const p4k = recordingReader({ offset: 4, packed: 16, size: 16, method: 0 }, 24,
    (offset, length) => Buffer.concat([Buffer.from("...."), body, Buffer.from("....")]).subarray(offset, offset + length), () => assert.fail("unpacked"));
  for (const recording of [http, p4k]) {
    assert.equal(recording.size, 16);
    assert.equal(text(await recording.read(0, 4)), "0123");
    assert.equal(text(await recording.read(10, 6)), "abcdef");
    assert.equal(text(await recording.read(0, recording.size)), "0123456789abcdef");
    await assert.rejects(async () => recording.read(12, 5), /Invalid recording range/);
    await assert.rejects(async () => recording.read(-1, 2), /Invalid recording range/);
  }
  assert.deepEqual(asked, [
    ["/data/audio/7.wem", "GET", "bytes=0-3"],
    ["/data/audio/7.wem", "GET", "bytes=10-15"],
    ["/data/audio/7.wem", "GET", "bytes=0-15"],
  ]);
  assert.equal((await http.read(3, 0)).length, 0);
  assert.equal(asked.length, 3, "nothing to ask for");
});

test("a server that ignores ranges is read from the one whole answer it gives", async () => {
  const body = Buffer.from("0123456789abcdef");
  const { asked, fetch } = server(body, { ranges: false });
  const recording = httpRecording("/data/audio/7.wem", body.length, fetch);
  assert.equal(text(await recording.read(4, 3)), "456");
  assert.equal(text(await recording.read(10, 6)), "abcdef");
  assert.equal(asked.length, 1);
});

test("a file that is missing or cut short says so", async () => {
  const gone = server(Buffer.alloc(0), { status: 404 });
  await assert.rejects(httpRecording("/data/audio/gone.wem", 10, gone.fetch).read(0, 4), /Missing audio: \/data\/audio\/gone\.wem/);
  await assert.rejects(httpSize("/data/audio/gone.wem", gone.fetch), /Missing audio/);
  const short = server(Buffer.from("0123"));
  await assert.rejects(httpRecording("/data/audio/short.wem", 10, short.fetch).read(2, 6), /Incomplete audio/);
  const whole = server(Buffer.from("0123"), { ranges: false });
  await assert.rejects(httpRecording("/data/audio/short.wem", 10, whole.fetch).read(2, 6), /Incomplete audio/);
  assert.equal(await httpSize("/data/audio/short.wem", short.fetch), 4);
  assert.deepEqual(short.asked.at(-1), ["/data/audio/short.wem", "HEAD", undefined]);
});

test("the decoder cuts a piece out of a server's file with the same reads as out of the archive", async () => {
  // The recording from the piece tests: twelve packets of a thousand frames.
  const { recording: build } = await import("../../helpers/fake-wem.js");
  const body = build();
  const { asked, fetch } = server(body);
  const reads = [];
  const p4k = { size: body.length, read: (start, length) => (reads.push([start, length]), body.subarray(start, start + length)) };
  const answers = [];
  for (const source of [httpRecording("/data/audio/7.wem", body.length, fetch), p4k]) {
    // Stands in for vgmstream: as many frames of stereo as the piece asks for.
    const decoder = vgmstream(() => {
      const files = new Map();
      return {
        FS: { writeFile: (name, bytes) => files.set(name, bytes), readFile: (name) => files.get(name) },
        callMain() {
          const wem = Buffer.from(files.get("source.wem")),
            frames = wem.readUInt32LE(20 + 24),
            wav = Buffer.alloc(44 + frames * 4);
          wav.write("RIFF", 0, "latin1");
          wav.write("WAVEfmt ", 8, "latin1");
          wav.writeUInt32LE(16, 16);
          wav.writeUInt16LE(2, 22);
          wav.writeUInt32LE(48000, 24);
          wav.writeUInt16LE(4, 32);
          wav.writeUInt16LE(16, 34);
          wav.write("data", 36, "latin1");
          wav.writeUInt32LE(frames * 4, 40);
          files.set("decoded.wav", new Uint8Array(wav));
          return 0;
        },
      };
    });
    answers.push(await decoder.decode("7", source, { from: 4500, frames: 1500 }));
    answers.push(await decoder.decode("7", source, { from: 6000, frames: 1500 }));
  }
  assert.deepEqual(answers[0].piece, { start: 4500, frames: 1500, total: 11700 });
  assert.deepEqual(answers[0], answers[2], "the same answer from either source");
  assert.deepEqual(answers[1], answers[3]);
  assert.deepEqual(asked.map(([, , range]) => /^bytes=(\d+)-(\d+)$/.exec(range).slice(1).map(Number)).map(([a, b]) => [a, b - a + 1]), reads,
    "and the same bytes asked of either: the head once, then each piece's packets");
  assert.equal(reads.length, 3);
});
