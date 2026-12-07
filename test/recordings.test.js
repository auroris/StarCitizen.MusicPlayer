// The store of decoded audio (public/recordings.js): what is claimed is
// decoded, in order; what is not is dropped and its decoding called off.
import test from "node:test";
import assert from "node:assert/strict";
import { PIECE, Recordings, Stream, readWav } from "../public/recordings.js";
import { blank, pieceStore, wavBytes } from "./helpers/fake-audio.js";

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
