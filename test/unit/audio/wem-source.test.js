// The page's side of an exported catalog's audio (src/audio/wem-source.ts): a
// few workers, and the readers the rest of the player asks.
import test from "node:test";
import assert from "node:assert/strict";
import { useWemRecordings, workerPool } from "../../../src/audio/wem-source.ts";
import { localRecordingReader, pieceSource, readPiece, recordingBytes, setLocalRecordingReader, setPieceReader } from "../../../src/audio/recording-source.ts";
import { Recordings } from "../../../src/audio/recordings.ts";
import { blank, wavBytes } from "../../helpers/fake-audio.js";

class FakeWorker {
  static made = [];
  posted = [];
  constructor() {
    FakeWorker.made.push(this);
  }
  postMessage(job) {
    this.posted.push(job);
  }
  answer(data) {
    this.onmessage({ data: { id: this.posted.at(-1).id, ...data } });
  }
  terminate() {
    this.terminated = true;
  }
}
const fresh = () => ((FakeWorker.made = []), () => new FakeWorker());
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("requests go to as many workers as the pool has, the rest waiting their turn", async () => {
  const pool = workerPool({ size: 2, makeWorker: fresh() });
  assert.equal(FakeWorker.made.length, 0, "no worker before it is needed");
  const answers = ["a", "b", "c"].map((path) => pool.request({ path }));
  assert.equal(FakeWorker.made.length, 2);
  const [one, two] = FakeWorker.made;
  assert.deepEqual([one.posted[0].path, two.posted[0].path], ["a", "b"]);
  two.answer({ wav: "B" });
  assert.equal(two.posted[1].path, "c", "the free worker takes the next");
  one.answer({ wav: "A" });
  two.answer({ error: "Missing audio: c" });
  assert.equal((await answers[0]).wav, "A");
  assert.equal((await answers[1]).wav, "B");
  await assert.rejects(answers[2], /Missing audio: c/);
});

test("a request called off while it waits is never sent; one already sent runs out", async () => {
  const pool = workerPool({ size: 1, makeWorker: fresh() });
  const first = new AbortController(),
    second = new AbortController();
  const sent = pool.request({ path: "a" }, first.signal),
    waiting = pool.request({ path: "b" }, second.signal),
    last = pool.request({ path: "c" });
  second.abort();
  first.abort();
  await assert.rejects(waiting, { name: "AbortError" });
  const [worker] = FakeWorker.made;
  worker.answer({ wav: "A" });
  assert.equal((await sent).wav, "A");
  assert.deepEqual(worker.posted.map((j) => j.path), ["a", "c"]);
  worker.answer({ wav: "C" });
  await last;
  const gone = new AbortController();
  gone.abort();
  await assert.rejects(pool.request({ path: "d" }, gone.signal), { name: "AbortError" });
  assert.equal(worker.posted.length, 2);
});

test("a worker that breaks fails its request and is replaced", async () => {
  const pool = workerPool({ size: 1, makeWorker: fresh() });
  const broken = pool.request({ path: "a" }),
    next = pool.request({ path: "b" });
  FakeWorker.made[0].onerror({ message: "out of memory", preventDefault() {} });
  await assert.rejects(broken, /The audio decoder stopped\. out of memory/);
  assert.equal(FakeWorker.made[0].terminated, true);
  assert.equal(FakeWorker.made.length, 2);
  FakeWorker.made[1].answer({ wav: "B" });
  assert.equal((await next).wav, "B");
});

test("the page reads .wem files through the workers, with their sizes, and Ogg files as they are", async (t) => {
  t.after(() => (setPieceReader(null), setLocalRecordingReader(undefined)));
  t.mock.method(globalThis, "fetch", async (url) => ({ ok: true, arrayBuffer: async () => "fetched " + url }));
  const media = { 7: { audio: "audio/7.wem", bytes: 1234 }, 8: { audio: "audio/8.wem" } };
  const pool = useWemRecordings(media, { size: 3, makeWorker: fresh() });
  assert.equal(pieceSource.lanes, 3);
  assert.equal(pool.size, 3);

  const piece = readPiece("audio/7.wem", 240000, 240000);
  await settle();
  const [worker] = FakeWorker.made;
  assert.deepEqual(worker.posted[0], { id: 1, path: "audio/7.wem", size: 1234, piece: { from: 240000, frames: 240000 } });
  worker.answer({ wav: "PCM", piece: { start: 240000, frames: 240000, total: 999999 } });
  assert.deepEqual(await piece, { bytes: "PCM", piece: { start: 240000, frames: 240000, total: 999999 } });

  // A whole recording, for an audition or a download: decoded to WAV.
  const whole = recordingBytes("audio/8.wem");
  await settle();
  assert.deepEqual(worker.posted[1], { id: 2, path: "audio/8.wem", size: undefined, piece: null });
  worker.answer({ wav: "WAV" });
  assert.equal(await whole, "WAV");

  assert.deepEqual(await readPiece("sources/mods/JukeboxMusic/a.ogg", 0, 240000), { bytes: "fetched /data/sources/mods/JukeboxMusic/a.ogg" });
  assert.equal(await localRecordingReader("sources/mods/JukeboxMusic/a.ogg"), "fetched /data/sources/mods/JukeboxMusic/a.ogg");
  assert.equal(worker.posted.length, 2, "the workers are not asked for those");
});

test("a 5.1 piece from the workers arrives in the player as stereo", async (t) => {
  t.after(() => (setPieceReader(null), setLocalRecordingReader(undefined)));
  const media = { 7: { audio: "audio/7.wem", bytes: 1234, channels: 6, sampleRate: 48000, channelLayout: 0x60f } };
  useWemRecordings(media, { size: 1, makeWorker: fresh() });
  const store = new Recordings({ blank }),
    stream = store.stream(media[7].audio, media[7].sampleRate, media[7].channelLayout);
  store.claim("me", [{ stream }]);
  await settle();
  // FL FR C LFE SL SR
  FakeWorker.made[0].answer({ wav: wavBytes([8192, 4096, 2048, 16384, 1024, 512], 6), piece: { start: 0, frames: 1, total: 1 } });
  await store.until(() => stream.covers());
  const piece = stream.pieces.get(0),
    h = Math.SQRT1_2;
  assert.equal(piece.numberOfChannels, 2);
  assert.ok(Math.abs(piece.getChannelData(0)[0] - (8192 + h * 2048 + h * 1024) / 32768) < 1e-6);
  assert.ok(Math.abs(piece.getChannelData(1)[0] - (4096 + h * 2048 + h * 512) / 32768) < 1e-6);
});

test("an idle worker that fails is replaced before the next decode", async () => {
  const pool = workerPool({ size: 1, makeWorker: fresh() });
  const first = pool.request({ path: "a" });
  const [worker] = FakeWorker.made;
  worker.answer({ wav: "A" });
  await first;
  worker.onerror(new Event("error"));
  const next = pool.request({ path: "b" });
  assert.equal(worker.posted.length, 1);
  FakeWorker.made[1].answer({ wav: "B" });
  assert.equal((await next).wav, "B");
});
