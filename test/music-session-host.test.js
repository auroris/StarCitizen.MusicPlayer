// The session driving the real audio host (over a fake player): the two are
// built against a contract, and these check they agree on it.
import test from "node:test";
import assert from "node:assert/strict";
import { MusicSession } from "../public/music-session.js";
import { MusicHost } from "../public/music-host.js";
import { world } from "./helpers/music-fixtures.js";
import { FakeOfflineContext, FakePlayer } from "./helpers/music-host-fakes.js";
import { EVENTS, logged, near } from "./helpers/music-session-setup.js";

async function setup({ tweak, before } = {}) {
  const w = world(),
    player = new FakePlayer(),
    errors = [];
  tweak?.(w);
  player.settings = w.settings;
  let c;
  const host = new MusicHost({ player, ...w, onNote: (text) => c.note("segment", text), onError: (e) => errors.push(e) });
  c = new MusicSession({ host, ...w, events: EVENTS, random: () => 0, onError: (e) => errors.push(e) });
  before?.(c);
  await c.begin();
  const run = (to) => {
    const ctx = player.ctx;
    for (; ctx.currentTime < to - 1e-9; ctx.currentTime = Math.round((ctx.currentTime + 0.1) * 10) / 10) c.tick();
    ctx.currentTime = to;
    c.tick();
  };
  return { c, host, player, run, errors, w };
}
const started = (player, id) => player.voices.filter((v) => v.id === id);

test("the host plays the session's pieces once each, on the session's clock", async () => {
  const { c, player, run, errors } = await setup();
  run(30);
  const entries = c.entries.map((e) => e.segmentId);
  assert.ok(entries.length >= 2, "the playlist moved on: " + entries);
  for (const id of new Set(entries)) assert.equal(started(player, id).length, entries.filter((x) => x === id).length, id + " started once per entry");
  const first = started(player, entries[0])[0];
  near(first.start, 0.05, "the first piece starts a margin after the start", 0.011);
  assert.equal(first.offset, 0);
  const snap = c.snapshot();
  assert.equal(snap.phase, "playing");
  assert.ok(snap.current.position > 0);
  assert.deepEqual(errors, []);
});

test("pausing, seeking back and resuming replays the entry through the host", async () => {
  const { c, player, run, errors } = await setup();
  run(4);
  await c.pause();
  assert.ok(player.calls.includes("suspend"));
  c.seek(0, 1);
  await c.playPause();
  run(6);
  const first = c.entries[0].segmentId,
    plays = started(player, first);
  assert.equal(plays.length, 2, "the piece is started again after the seek");
  assert.ok(player.ended.includes(plays[0]), "and the earlier instance was ended");
  assert.ok(plays[1].offset > 0.5, "part-way in: " + plays[1].offset);
  assert.deepEqual(errors, []);
});

test("Hold loops a piece through the host with its entry cue on its exit cue", async () => {
  const { c, player, run, errors } = await setup({ before: (s) => s.setCondition("G", "K") });
  c.setDecisionMode("wait");
  run(1);
  const e = c.entries[0],
    v = c.timeline.engine.voices().find((x) => x.id === e.voice),
    length = (v.exitAt - v.entryAt) / 48000;
  run(0.05 + length * 2 + 2);
  const plays = started(player, e.segmentId);
  assert.ok(plays.length >= 3, "the piece came round: " + plays.length);
  // Where a cue of the piece falls in audio time for one of its instances.
  const heard = (play, cue) => play.start - play.offset + (cue - v.origin) / 48000;
  near(heard(plays[1], v.entryAt), heard(plays[0], v.exitAt), "entry cue lands on exit cue", 0.001);
  near(heard(plays[2], v.entryAt), heard(plays[1], v.exitAt), "and again on the next round", 0.001);
  assert.equal(c.entries.length, 1, "the log is not lengthened");
  assert.deepEqual(errors, []);
});

test("a download goes through the host's offline render", async () => {
  const { c, player, run, errors } = await setup();
  run(12);
  // Every recording counts as already decoded for live playback.
  player.buffers = { get: (path) => ({ sampleRate: 48000, duration: 100, path }) };
  FakeOfflineContext.made.length = 0;
  const [left, right] = await c.render({ Context: FakeOfflineContext });
  assert.ok(left instanceof ArrayBuffer && right instanceof ArrayBuffer);
  assert.ok(FakeOfflineContext.made[0].sources.length >= 1, "the pieces were scheduled offline");
  assert.equal(c.busy, null);
  assert.deepEqual(errors, []);
});

test("a piece whose audio fails to load is noted in the log and the music goes on", async () => {
  const { c, player, run, errors } = await setup({ tweak: (w) => (w.segments.get("a2").broken = true) });
  run(30);
  const ids = c.entries.map((e) => e.segmentId);
  assert.ok(ids.includes("a2"), "the piece still has its entry: " + ids);
  assert.ok(ids.indexOf("a2") < ids.length - 1, "and the log moves past it: " + ids);
  assert.ok(logged(c, /Could not load the audio for Part 2 of 2; it plays silently/));
  assert.equal(c.log.filter((l) => /Could not load/.test(l.text)).length, 1, "noted once");
  assert.equal(started(player, "a2").length, 0);
  assert.equal(c.snapshot().phase, "playing");
  assert.equal(errors.length, 1);
});
