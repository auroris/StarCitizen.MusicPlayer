// The Player (src/audio/engine.ts) on audio in pieces, live: when a voice is
// primed near a piece boundary, and how a switch track's stretches stop and
// go on when their ends move.
import test from "node:test";
import assert from "node:assert/strict";
import { Player } from "../../../src/audio/engine.ts";
import { PIECE } from "../../../src/audio/recordings.ts";
import { FakeBuffer, pieceStore } from "../../helpers/fake-audio.js";
import { Param } from "../../helpers/music-host-fakes.js";
import { world } from "../../helpers/music-fixtures.js";

const RATE = 48000,
  SECONDS = PIECE / RATE;
const round = (x) => Math.round(x * 1e6) / 1e6;

// A context that plays (no startRendering): sources keep when they start,
// from where, through what, and when they stop.
function context() {
  const sources = [];
  const node = () => ({ gain: new Param(), outputs: [], connect(n) { this.outputs.push(n); return n; }, disconnect() { this.outputs = []; } });
  return {
    sources,
    currentTime: 0,
    sampleRate: RATE,
    destination: node(),
    resume: async () => {},
    createGain: node,
    createBufferSource() {
      const s = node();
      s.start = (when, offset, duration) => Object.assign(s, { when, from: offset, duration });
      s.stop = (when = 0) => (s.stopped = when);
      sources.push(s);
      return s;
    },
  };
}
// Recording `path` `seconds` long, with pieces `decoded` in.
function decode(store, path, seconds, decoded) {
  const stream = store.stream(path),
    total = seconds * RATE;
  stream.total = total;
  for (const i of decoded) stream.pieces.set(i, new FakeBuffer(2, Math.min(PIECE, total - i * PIECE), RATE));
  return stream;
}

test("a voice is primed only once every piece of its first seconds is decoded, not just the first", (t) => {
  const w = world(),
    { store } = pieceStore(),
    player = new Player(w.media, w.nodes, store);
  t.after(() => player.stop());
  const prepared = player.prepare(w.segments.get("a2")), // twenty seconds of m.ogg
    stream = decode(store, "m.ogg", 20, [0]);
  assert.equal(player.primed(prepared, 0), true, "the opening: the first piece is enough");
  assert.equal(player.primed(prepared, SECONDS - 0.5), false, "half a second before the second piece: it is needed too");
  stream.pieces.set(1, new FakeBuffer(2, PIECE, RATE));
  assert.equal(player.primed(prepared, SECONDS - 0.5), true);
  assert.equal(player.primed(prepared, 2 * SECONDS - 0.5), false, "the rest of the recording is not waited for, only what sounds first");
  // At the end of a recording there is nothing past it to wait for.
  stream.pieces.set(3, new FakeBuffer(2, PIECE, RATE));
  assert.equal(player.primed(prepared, 19), true);
  // A clip that goes round a short recording needs it round once.
  const loop = world();
  loop.segments.get("f2").tracks[0].clips[0].fEndTrimOffset = "4000"; // twelve seconds of an eight-second recording
  loop.segments.get("f2").durationMs = 12000;
  const short = pieceStore().store,
    looping = new Player(loop.media, loop.nodes, short),
    looped = looping.prepare(loop.segments.get("f2")),
    s = decode(short, "m.ogg", 8, [1]);
  assert.equal(looping.primed(looped, 7), false, "round to the first piece");
  s.pieces.set(0, new FakeBuffer(2, PIECE, RATE));
  assert.equal(looping.primed(looped, 7), true);
});

// b1's track tb1 is a switch track: sub-track 0 plays m.ogg, 1 plays m2.ogg.
test("a voice that stops inside its first seconds waits only for what it will still sound", (t) => {
  const w = world(),
    { store } = pieceStore(),
    player = new Player(w.media, w.nodes, store);
  t.after(() => player.stop());
  const prepared = player.prepare(w.segments.get("a2")), // twenty seconds of m.ogg
    at = SECONDS - 0.5;
  decode(store, "m.ogg", 20, [0]);
  assert.equal(player.primed(prepared, at), false, "playing on, it needs the second piece");
  // A claim made ahead ends at the voice's stop, so the piece past it is
  // never decoded: waiting for it would never end.
  assert.equal(player.primed(prepared, at, SECONDS - 0.2), true, "it stops before the second piece");
  assert.equal(player.primed(prepared, at, SECONDS), true, "it stops on the boundary itself");
  assert.equal(player.primed(prepared, at, SECONDS + 0.1), false, "a stop past the boundary still needs the second piece");
  assert.equal(player.primed(prepared, at, at), true, "nothing left to sound");
  // What it waits for is within what a claim to that stop asks of the store.
  for (const until of [SECONDS - 0.2, SECONDS, SECONDS + 0.1, 2 * SECONDS, 7.3]) {
    const asked = [];
    const probe = new Player(w.media, w.nodes, { ...store, stream: (...a) => store.stream(...a), claim: (_owner, wants) => asked.push(...wants) });
    const piece = probe.prepare(w.segments.get("a2")),
      stream = piece.clips[0].stream;
    probe.claim("playing", [{ prepared: piece, at: Math.floor(at / 5) * 5, until, ahead: true }]);
    const claimed = new Set(asked.flatMap((x) => x.stream.indexes(x.from, x.to)));
    const before = new Map(stream.pieces);
    stream.pieces = new Map([...claimed].map((i) => [i, new FakeBuffer(2, PIECE, RATE)]));
    assert.equal(probe.primed(piece, at, until), true, "everything claimed to " + until + " s is enough to start");
    stream.pieces = before;
  }
});
function switching() {
  const w = world();
  w.nodes.tb1 = { SwitchParams: { uGroupID: "S", uDefaultSwitch: "s0", arSwitchAssoc: ["s0", "s1"] } };
  const track = w.segments.get("b1").tracks[0];
  track.clips.push({ ...track.clips[0], trackID: 1, sourceID: "m2" });
  return w;
}
// To `take` at `at` (context seconds), fading in over `lead` seconds before.
const swapTo = (take, at, lead = 1) => ({ track: "tb1", take, in: [[at - lead, 0, true], [at, 1, false]], out: [[at, 1, true], [at, 0, true]] });

test("a stretch cut short stops its pieces there, so a sub-track that comes back is not doubled", (t) => {
  const w = switching(),
    { store } = pieceStore(),
    player = new Player(w.media, w.nodes, store);
  player.ctx = context();
  t.after(() => player.stop());
  decode(store, "m.ogg", 8, [0, 1]);
  decode(store, "m2.ogg", 8, [0, 1]);
  const voice = player.schedule(player.prepare(w.segments.get("b1"), { tb1: 0 }), 1, 0, 0, {}, []);
  // Each source as [when, offset into its recording, the sub-track gain it plays through, when it stops].
  const reach = (node) => [...voice.takeGains].find(([, g]) => g.node === node)?.[0] ?? node.outputs.map(reach).find(Boolean) ?? null;
  const sounds = () => player.ctx.sources.map((s) => [round(s.when), round(s.from), reach(s), s.stopped === undefined ? undefined : round(s.stopped)]);
  assert.deepEqual(sounds(), [[1, 0, "tb1|0", undefined], [round(1 + SECONDS), 0, "tb1|0", undefined]], "both pieces of 0");
  // To 1 at 4 s: 0's pieces stop there, the second before it ever starts.
  player.swap(voice, [swapTo(1, 4)]);
  assert.deepEqual(sounds().slice(0, 2).map((s) => s[3]), [4, 4]);
  // Back to 0 at 6.3 s: 1 stops once faded out, and 0 plays once, from 5.8 s.
  player.swap(voice, [swapTo(1, 4), swapTo(0, 6.3, 0.5)]);
  const back = sounds();
  assert.deepEqual(back.filter((s) => s[2] === "tb1|1").map((s) => s[3]), [6.3, 6.3]);
  const zero = back.filter((s) => s[2] === "tb1|0" && !(s[3] <= s[0]));
  assert.deepEqual(zero.map((s) => [s[0], s[1], s[3]]), [
    [1, 0, 4],
    [5.8, 4.8, undefined],
    [round(1 + SECONDS), 0, undefined],
  ], "what plays of 0 at any moment, once");
  // Taken back: 1 goes on from where it stopped, on the same frame.
  player.swap(voice, [swapTo(1, 4)]);
  const kept = sounds().filter((s) => s[2] === "tb1|1");
  assert.deepEqual(kept.map((s) => [s[0], s[1], s[3]]), [
    [3, 2, 6.3],
    [round(1 + SECONDS), 0, 6.3],
    [6.3, 0.3, undefined],
  ]);
});
