// The Player on audio that arrives in pieces (src/audio/engine.ts over
// src/audio/recordings.ts): what it claims, when a voice may start, and how a
// clip's pieces are laid one after another on the audio clock.
import test from "node:test";
import assert from "node:assert/strict";
import { Player } from "../../../src/audio/engine.ts";
import { PIECE } from "../../../src/audio/recordings.ts";
import { FakeBuffer, pieceStore } from "../../helpers/fake-audio.js";

const RATE = 48000,
  SECONDS = PIECE / RATE;
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, msg + ": " + a + " vs " + b);

// One layer playing recording "m" from its start; `clip` overrides its timing (ms).
function world(seconds = 12, clip = {}) {
  const segment = {
    id: "s1",
    durationMs: seconds * 1000,
    tracks: [{ id: "t1", clips: [{ trackID: 0, sourceID: "m", fPlayAt: 0, fBeginTrimOffset: 0, fEndTrimOffset: 0, fSrcDuration: seconds * 1000, ...clip }] }],
  };
  return { segment, media: { m: { audio: "m.wav", sampleRate: RATE } } };
}
function context(o = {}) {
  const starts = [];
  const node = () => ({
    gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {} },
    connect: (target) => target,
    disconnect() {},
  });
  return {
    starts,
    currentTime: 0,
    sampleRate: RATE,
    destination: {},
    resume: async () => {},
    createGain: node,
    createBufferSource() {
      const source = { ...node(), stopped: false };
      source.start = (when, offset, duration) => starts.push({ when, offset, duration, buffer: source.buffer, source });
      source.stop = () => (source.stopped = true);
      return source;
    },
    ...o,
  };
}
// A player whose recording "m" has the given pieces decoded already.
function setup({ seconds = 12, clip, decoded = [], offline = false, total = seconds * RATE } = {}) {
  const w = world(seconds, clip),
    audio = pieceStore({ total }),
    player = new Player(w.media, {}, audio.store),
    stream = audio.store.stream("m.wav");
  player.ctx = context(offline ? { startRendering: async () => ({}) } : {});
  const give = (index) => {
    stream.total = total;
    stream.pieces.set(index, new FakeBuffer(2, Math.min(PIECE, total - index * PIECE), RATE));
  };
  decoded.forEach(give);
  return { ...w, ...audio, player, stream, give, ctx: player.ctx, starts: player.ctx.starts };
}

test("a clip's pieces follow one another on exact frames, each as its time nears", (t) => {
  // Twelve seconds of a recording fifteen seconds long.
  const { player, segment, starts, ctx, give, store } = setup({ decoded: [0, 1], total: 15 * RATE, clip: { fSrcDuration: 15000, fEndTrimOffset: -3000 } });
  t.after(() => player.stop());
  const voice = player.schedule(player.prepare(segment), 1.00001, 0, 0, {});
  assert.equal(starts.length, 2, "what sounds within the next seconds; the third piece is far off");
  const [a, b] = starts;
  near(a.when * RATE, Math.round(1.00001 * RATE), "on a frame of the context");
  near((b.when - a.when) * RATE, PIECE, "the second exactly where the first ends");
  assert.deepEqual([a.offset, a.duration, b.offset, b.duration], [0, undefined, 0, undefined], "each to its own end");
  ctx.currentTime = 4;
  player.tick();
  assert.equal(starts.length, 2, "the third is not decoded yet");
  give(2);
  store.poke();
  assert.equal(starts.length, 3, "it arrives and takes its place");
  near((starts[2].when - a.when) * RATE, 2 * PIECE, "at its own time");
  near(starts[2].duration, 12 - 2 * SECONDS, "cut where the clip ends, short of the piece");
  assert.equal(voice.sources.length, 3);
  starts[0].source.onended();
  assert.equal(voice.sources.length, 2, "a piece that has played is let go");
  player.stop();
  assert.ok(starts.slice(1).every((s) => s.source.stopped));
});

test("a piece decoded after its moment joins part-way in", (t) => {
  const { player, segment, starts, ctx, give, store } = setup();
  t.after(() => player.stop());
  player.schedule(player.prepare(segment), 1, 0, 0, {});
  assert.equal(starts.length, 0);
  ctx.currentTime = 2.5;
  give(0);
  store.poke();
  assert.equal(starts.length, 1);
  near(starts[0].when, 2.52, "a moment from now");
  near(starts[0].offset, 1.52, "where the music is by then");
});

test("a voice started part-way plays from inside the piece that holds that moment", (t) => {
  const { player, segment, starts } = setup({ decoded: [1, 2] });
  t.after(() => player.stop());
  player.schedule(player.prepare(segment), 0.5, 7, 0, {});
  assert.equal(starts.length, 2);
  near(starts[0].offset, 7 - SECONDS, "two seconds into the second piece");
  near(starts[1].when - starts[0].when, 2 * SECONDS - 7, "the third when the second runs out");
});

test("non-repeating clips clamp tiny negative begin trim offsets to zero", (t) => {
  const { player, segment, starts } = setup({ seconds: 2, clip: { fPlayAt: 1000.5, fBeginTrimOffset: -0.5 }, decoded: [0] });
  t.after(() => player.stop());
  segment.durationMs = 5000;
  player.schedule(player.prepare(segment), 0, 0, 0, {});
  assert.equal(starts.length, 1);
  assert.equal(starts[0].offset, 0);
});

test("a clip stretched past its recording goes round it", (t) => {
  // Two seconds of recording under a clip five seconds long.
  const { player, segment, starts } = setup({ seconds: 2, clip: { fEndTrimOffset: 3000 }, decoded: [0], total: 2 * RATE });
  t.after(() => player.stop());
  segment.durationMs = 5000;
  player.schedule(player.prepare(segment), 0, 0, 0, {});
  assert.deepEqual(starts.map((s) => [s.when, s.offset, s.duration]), [[0, 0, undefined], [2, 0, undefined], [4, 0, 1]]);
});

test("an offline render gets every piece at once, also those far ahead", () => {
  const { player, segment, starts } = setup({ decoded: [0, 1, 2], offline: true });
  player.schedule(player.prepare(segment), 0, 0, 0, {});
  assert.deepEqual(starts.map((s) => s.when), [0, SECONDS, 2 * SECONDS]);
  assert.equal(player.unwatch, undefined, "and nothing is left watching the store");
});

test("cueing a track decodes its opening; playing it claims the rest and waits only for the opening", async (t) => {
  const { player, segment, store, names, answer, drain, starts, stream } = setup({ seconds: 18 });
  t.after(() => player.stop());
  player.cue(segment, {}, 0);
  await answer();
  assert.deepEqual(names(), [], "the opening and no more");
  assert.equal(player.primed(player.last.prepared, 0), true);
  assert.equal(player.primed(player.last.prepared, 6), false);
  const playing = player.play(segment, {}, 6, {});
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(names(), ["m.wav#1"], "from where it plays");
  assert.equal(starts.length, 0, "not before its first audio");
  await answer();
  await playing;
  assert.ok(player.current, "it sounds as soon as that piece is in");
  near(starts[0].offset, 6 - SECONDS, "from six seconds in");
  await drain();
  assert.ok(stream.covers(), "and the rest is decoded while it plays, round to the start");
  player.uncue();
  assert.equal(store.bytes, 0);
});

test("a track selected away from while it loads never starts", async (t) => {
  const { player, segment, starts, answer } = setup();
  t.after(() => player.stop());
  const playing = player.play(segment, {}, 0, {});
  player.stop();
  await playing;
  await answer();
  assert.equal(player.current, null);
  assert.equal(starts.length, 0);
});

test("a recording that cannot be read fails the play, and stays silent in a voice", async (t) => {
  const { player, segment, fail, stream, starts } = setup();
  t.after(() => player.stop());
  const playing = player.play(segment, {}, 0, {});
  const failed = assert.rejects(playing, /Missing audio: m\.wav/);
  await new Promise((resolve) => setImmediate(resolve));
  await fail(0, "Missing audio: m.wav");
  await failed;
  const prepared = player.last.prepared;
  assert.equal(player.failure(prepared), stream.failed);
  assert.equal(player.primed(prepared, 0), true, "not waited for");
  player.schedule(prepared, 0, 0, 0, {});
  assert.equal(starts.length, 0);
  await assert.rejects(player.complete(prepared), /Missing audio/);
});

test("complete waits for every piece a track needs", async () => {
  const { player, segment, drain } = setup();
  const prepared = player.prepare(segment);
  let done = false;
  player.claim("mix", [{ prepared }]);
  const whole = player.complete(prepared).then(() => (done = true));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(done, false);
  await drain();
  await whole;
  assert.equal(done, true);
  player.release("mix");
});

test("a loop plays the whole recording as one buffer", async (t) => {
  const { player, drain, starts, store } = setup({ seconds: 7 });
  t.after(() => player.stop());
  player.media.m.loopingInfo = { start: RATE, end: 5 * RATE };
  const looping = player.loop("m", {});
  await new Promise((resolve) => setImmediate(resolve));
  await drain();
  await looping;
  assert.equal(starts.length, 1);
  assert.equal(starts[0].buffer.length, 7 * RATE);
  assert.deepEqual([starts[0].source.loop, starts[0].source.loopStart, starts[0].source.loopEnd], [true, 1, 5]);
  assert.equal(store.bytes, 0, "its pieces are let go once joined");
});
