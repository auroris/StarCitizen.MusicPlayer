// The store of decoded audio (src/audio/recordings.ts): what is claimed is
// decoded, in order; what is not is dropped and its decoding called off.
import test from "node:test";
import assert from "node:assert/strict";
import { PIECE, Recordings, Stream, readWav } from "../../../src/audio/recordings.ts";
import { cutWav } from "../../../src/audio/wem-pieces.ts";
import { FakeBuffer, blank, pieceStore, wavBytes } from "../../helpers/fake-audio.js";

const SECONDS = PIECE / 48000;

test("a recording's first piece is asked for alone: its answer says how many follow", async () => {
  const { store, names, answer, drain } = pieceStore({ lanes: 4 });
  const a = store.stream("a.wav");
  store.claim("me", [{ stream: a }]);
  assert.deepEqual(names(), ["a.wav#0"]);
  assert.equal(a.total, null);
  await answer();
  assert.equal(a.total, 3 * PIECE + 1000);
  assert.deepEqual(names(), ["a.wav#1", "a.wav#2", "a.wav#3"], "now the rest, as many at once as the source takes");
  await drain();
  assert.ok(a.covers());
  assert.equal(a.find(PIECE + 5).start, PIECE);
  assert.equal(a.find(3 * PIECE + 999).frames, 1000, "the last piece is as long as what is left");
  assert.equal(store.bytes, (3 * PIECE + 1000) * 2 * 4);
});

test("pieces are decoded from what sounds first on to the end, then round to those before", async () => {
  const { store, asked, drain } = pieceStore();
  const a = store.stream("a.wav");
  store.claim("me", [{ stream: a, first: 2.5 * SECONDS }]);
  await drain();
  assert.deepEqual(asked.map((x) => x.index), [2, 3, 0, 1]);
});

test("only the part of a recording that is claimed is decoded", async () => {
  const { store, asked, drain } = pieceStore();
  const a = store.stream("a.wav");
  store.claim("me", [{ stream: a, from: 1.2 * SECONDS, to: 2.1 * SECONDS }]);
  await drain();
  assert.deepEqual(asked.map((x) => x.index), [1, 2]);
  assert.ok(a.covers(1.2 * SECONDS, 2.1 * SECONDS));
  assert.ok(!a.covers());
});

test("the layers of a claim go forward together, and a lower rank goes first", async () => {
  const { store, asked, drain } = pieceStore({ totals: { "c.wav": PIECE } });
  const [a, b, c] = ["a.wav", "b.wav", "c.wav"].map((p) => store.stream(p));
  store.claim("guess", [{ stream: c }], 3);
  store.claim("playing", [{ stream: a }, { stream: b }], 0);
  await drain();
  assert.deepEqual(
    asked.map((x) => x.path[0] + x.index),
    ["c0", "a0", "b0", "a1", "b1", "a2", "b2", "a3", "b3"],
    "the guess had the only lane when it was claimed; after that it waits for all that plays",
  );
});

test("a claim replaced drops its pieces at once and calls off its reads", async () => {
  const { store, asked, names, answer } = pieceStore();
  const a = store.stream("a.wav"),
    b = store.stream("b.wav");
  store.claim("library", [{ stream: a }]);
  await answer();
  assert.equal(a.pieces.size, 1);
  const reading = asked.at(-1);
  assert.equal(reading.index, 1);
  store.claim("library", [{ stream: b }]);
  assert.equal(a.pieces.size, 0, "thrown away");
  assert.equal(reading.signal.aborted, true, "called off");
  assert.deepEqual(names().at(-1), "b.wav#0");
  // A read that comes back after it was called off is not kept.
  reading.resolve({ bytes: wavBytes([1, 2]), piece: { start: PIECE, frames: PIECE, total: 3 * PIECE + 1000 } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(a.pieces.size, 0);
  store.release("library");
  assert.equal(asked.at(-1).signal.aborted, true);
  assert.equal(store.bytes, 0);
});

test("pieces two claims share stay until both let go", async () => {
  const { store, asked, drain } = pieceStore({ total: PIECE });
  const a = store.stream("a.wav");
  store.claim("playing", [{ stream: a }]);
  await drain();
  store.claim("hover", [{ stream: a }], 2);
  assert.equal(asked.length, 1, "decoded once");
  store.release("playing");
  assert.ok(a.covers());
  store.release("hover");
  assert.equal(a.pieces.size, 0);
});

test("a source that cannot cut gives the whole recording as its one piece", async () => {
  const { store, names, whole } = pieceStore({ total: 10 * PIECE });
  const a = store.stream("jukebox.ogg");
  store.claim("me", [{ stream: a, first: 30 }]);
  assert.deepEqual(names(), ["jukebox.ogg#6"]);
  await whole();
  assert.deepEqual(names(), [], "nothing more to ask");
  assert.ok(a.whole && a.covers());
  assert.equal(a.total, 10 * PIECE);
  assert.deepEqual([a.find(0).start, a.find(7 * PIECE).start, a.find(7 * PIECE).frames], [0, 0, 10 * PIECE]);
});

test("a recording that cannot be read is marked, not asked for again while claimed, and tried anew later", async () => {
  const { store, names, fail, answer } = pieceStore();
  const a = store.stream("gone.wav"),
    b = store.stream("b.wav");
  store.claim("me", [{ stream: a }, { stream: b }]);
  await fail(0, "Missing audio: gone.wav");
  assert.match(a.failed.message, /Missing audio: gone\.wav/);
  await answer();
  assert.ok(names().every((n) => n.startsWith("b.wav")), "the other layer goes on");
  store.release("me");
  assert.equal(a.failed, null);
  store.claim("me", [{ stream: a }]);
  assert.deepEqual(names().at(-1), "gone.wav#0");
});

test("until resolves with the first result that counts, and rejects when the test throws", async () => {
  const { store, answer } = pieceStore({ total: PIECE });
  const a = store.stream("a.wav");
  assert.equal(await store.until(() => "at once"), "at once");
  const decoded = store.until(() => a.covers());
  const broken = store.until(() => {
    if (a.total != null) throw Error("no good");
  });
  const rejected = assert.rejects(broken, /no good/);
  store.claim("me", [{ stream: a }]);
  await answer();
  assert.equal(await decoded, true);
  await rejected;
  assert.equal(store.listeners.size, 0, "nobody is left listening");
  let pokes = 0;
  const off = store.listen(() => pokes++);
  store.poke();
  off();
  store.poke();
  assert.equal(pokes, 1);
});

test("a wrong guess at a recording's rate is put right by its first piece", async () => {
  const store = new Recordings({
    blank,
    lanes: () => 1,
    read: async (path, from) => ({ bytes: wavBytes([0, 0], 1, 44100), piece: { start: from, frames: 2, total: 2 * PIECE } }),
  });
  const a = store.stream("a.wav");
  assert.equal(a.rate, 48000);
  assert.equal(store.stream("known.wav", 32000).rate, 32000);
  store.claim("me", [{ stream: a }]);
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(a.rate, 44100);
  assert.equal(a.seconds, (2 * PIECE) / 44100);
  assert.ok(a.covers());
});

test("readWav reads channels, rate and samples; a piece becomes floats per channel", () => {
  const pcm = readWav(wavBytes([16384, -16384, 32767, -32768], 2, 44100));
  assert.deepEqual([pcm.channels, pcm.rate, pcm.frames], [2, 44100, 2]);
  assert.deepEqual([...pcm.samples], [16384, -16384, 32767, -32768]);
  const buffer = new Recordings({ blank }).make(pcm);
  assert.deepEqual([...buffer.getChannelData(0).subarray(0, 2)], [0.5, 32767 / 32768]);
  assert.deepEqual([...buffer.getChannelData(1).subarray(0, 2)], [-0.5, -1]);
  assert.throws(() => readWav(new ArrayBuffer(64)), /Unreadable audio piece/);
});

test("join lays a decoded recording's pieces end to end in one buffer", async () => {
  const { store, drain } = pieceStore({ total: 2 * PIECE + 10 });
  const a = store.stream("a.wav");
  store.claim("me", [{ stream: a }]);
  await drain();
  const all = store.join(a);
  assert.deepEqual([all.length, all.numberOfChannels, all.sampleRate], [2 * PIECE + 10, 2, 48000]);
  assert.deepEqual(all.copies.filter(([c]) => c === 0).map(([, at]) => at), [0, PIECE, 2 * PIECE]);
});

// ── More than two channels ───────────────────────────────────────────────
const H = Math.SQRT1_2;
// One frame of 5.1 (FL FR C LFE SL SR) and what Wwise folds it to.
const FIVE_ONE = [8192, 4096, 2048, 16384, 1024, 512];
const FOLDED = [(8192 + H * 2048 + H * 1024) / 32768, (4096 + H * 2048 + H * 512) / 32768];
const close = (actual, expected) =>
  assert.ok(actual.every((v, i) => Math.abs(v - expected[i]) < 1e-6), actual + " ≈ " + expected);

// The first piece of `path`, read as `bytes`, decoded by a store.
async function firstPiece(bytes, rate, mask, path = "a.wem") {
  const store = new Recordings({ blank, lanes: () => 1, read: async () => ({ bytes, piece: { start: 0, frames: 1, total: 1 } }) });
  const stream = store.stream(path, rate, mask);
  store.claim("me", [{ stream }]);
  await store.until(() => stream.covers() || stream.failed);
  if (stream.failed) throw stream.failed;
  return stream.pieces.get(0);
}
const frame = (buffer) => Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)[0]);

test("a piece of 5.1 is folded to stereo by the catalog's mask as it is decoded", async () => {
  const buffer = await firstPiece(wavBytes(FIVE_ONE, 6), 48000, 0x60f);
  assert.equal(buffer.numberOfChannels, 2);
  close(frame(buffer), FOLDED);
});

test("without the catalog's mask, a piece's WAV may give its own", async () => {
  const wav = cutWav(new Uint8Array(wavBytes(FIVE_ONE, 6)), 0, 1, 0x60f);
  const pcm = readWav(wav.buffer);
  assert.deepEqual([pcm.channels, pcm.frames, pcm.mask], [6, 1, 0x60f]);
  close(frame(await firstPiece(wav.buffer, 48000, undefined)), FOLDED);
  close(frame(await firstPiece(wav.buffer, 48000, 0x60f)), FOLDED);
});

test("a recording of 7.1.4 arrives as stereo", async () => {
  // FL FR C LFE BL BR SL SR HFL HFR HBL HBR, each its own power of two.
  const samples = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048].map((v) => v * 8);
  const buffer = await firstPiece(wavBytes(samples, 12), 48000, 0x2d63f);
  const [fl, fr, c, , bl, br, sl, sr, hfl, hfr, hbl, hbr] = samples;
  close(frame(buffer), [
    (fl + H * (c + sl + bl + hfl) + 0.5 * hbl) / 32768,
    (fr + H * (c + sr + br + hfr) + 0.5 * hbr) / 32768,
  ]);
});

test("a recording whose mask is missing or does not fit is kept as it is, for the output to fold", async () => {
  for (const mask of [undefined, 0, 0x63f, 0x13f]) {
    const buffer = await firstPiece(wavBytes(FIVE_ONE, 6), 48000, mask);
    assert.equal(buffer.numberOfChannels, 6, String(mask));
    close(frame(buffer), FIVE_ONE.map((v) => v / 32768));
  }
});

test("stereo and mono are decoded as before, whatever their mask", async () => {
  const stereo = await firstPiece(wavBytes([16384, -8192], 2), 48000, 0x3);
  assert.deepEqual(frame(stereo), [0.5, -0.25]);
  const mono = await firstPiece(wavBytes([16384], 1), 48000, 0x4);
  assert.deepEqual(frame(mono), [0.5]);
});

test("a whole recording, from a source that cannot cut, is folded by the catalog's mask", async () => {
  const six = new FakeBuffer(6, 10, 48000);
  FIVE_ONE.forEach((v, c) => (six.getChannelData(c)[0] = v / 32768));
  const store = new Recordings({ blank, lanes: () => 1, read: async () => ({ bytes: "encoded" }), decode: async () => six });
  const folded = store.stream("a.wem", 48000, 0x60f),
    kept = store.stream("b.wem", 48000);
  store.claim("me", [{ stream: folded }, { stream: kept }]);
  await store.until(() => folded.covers() && kept.covers());
  assert.equal(folded.pieces.get(0).numberOfChannels, 2);
  assert.equal(folded.pieces.get(0).length, 10);
  close(frame(folded.pieces.get(0)), FOLDED);
  assert.equal(kept.pieces.get(0), six, "no mask: as the browser decoded it");
});

test("a stream lists its pieces only as far as it is known", () => {
  const s = new Stream("a.wav");
  assert.deepEqual(s.indexes(0, Infinity, 12), [2], "length unknown: the one piece that says");
  s.total = 2.5 * PIECE;
  assert.deepEqual(s.indexes(), [0, 1, 2]);
  assert.deepEqual(s.indexes(0, Infinity, 99), [2, 0, 1], "first past the end starts at the last");
  assert.deepEqual(s.indexes(5, 5), []);
  assert.deepEqual(s.indexes(4.9, 5.1), [0, 1]);
  assert.equal(s.find(0), null);
  assert.equal(s.covers(), false);
});
