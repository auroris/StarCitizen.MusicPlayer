// Auditions: hearing where a way on leads, the log left as it is.
import test from "node:test";
import assert from "node:assert/strict";
import { ids, near, setup, voicesOf } from "../../helpers/music-session-setup.js";

const state = (c) => JSON.stringify([c.timeline.commands, c.marks, c.timeline.time, c.sync]);

test("an audition plays across the change and leaves the log and the playhead alone", async () => {
  // b1 with a long tail, so it is still sounding when the audition ends.
  const { c, host, run, at } = await setup((w) => (w.segments.get("b1").durationMs = 20000));
  run(1.5);
  const before = state(c),
    position = c.snapshot().current.position;
  await c.audition(0, "G=B");
  assert.deepEqual(c.snapshot().audition, { index: 0, id: "G=B" });
  assert.equal(c.sounding, true);
  assert.equal(c.phase, "paused", "the session steps aside");
  run(at() + 3);
  // The rule to B waits for the next bar (3.05 s), less than two seconds
  // off: the audition starts at the playhead, part-way into a1, and b1
  // comes in on the bar.
  const a1 = voicesOf(host, "a1").at(-1),
    [b1] = voicesOf(host, "b1");
  near(a1.offset, 1.45, "a1 from the playhead", 0.06);
  near(b1.start - a1.start, 1.55, "b1 on the bar", 0.06);
  near(b1.offset, 0, "from its start");
  assert.equal(state(c), before, "nothing was logged and the simulation did not move");
  const began = at() - 3;
  while (c.snapshot().audition && at() < began + 20) run(at() + 0.1);
  near(at() - began, 9.6, "it ends by itself, eight seconds into the new piece", 0.2);
  assert.equal(c.phase, "playing", "and the session goes on");
  near(c.snapshot().current.position, position, "from where it stood", 0.2);
  assert.deepEqual(ids(c), ["a1"]);
  assert.equal(c.sync.groups.G, "A");
  const again = voicesOf(host, "a1").at(-1);
  near(again.offset, 1.5, "the piece picked up part-way", 0.1);
  assert.ok(b1.points.at(-1)[1] === 0, "the auditioned piece was faded out");
});

test("paused, an audition plays and leaves the session paused", async () => {
  const { c, host, run, at } = await setup();
  run(1.5);
  await c.pause();
  const suspended = host.calls.suspend,
    before = state(c);
  await c.audition(0, "G=C", "last");
  assert.equal(c.sounding, true);
  run(at() + 4);
  // Held for the last decision point: the change lands on the exit cue.
  const a1 = voicesOf(host, "a1").at(-1),
    [c1] = voicesOf(host, "c1");
  near(a1.offset, 7, "a1 from two seconds before its exit cue", 0.06);
  assert.ok(c1, "and the piece the change leads to");
  run(at() + 9);
  assert.equal(c.sounding, false);
  assert.equal(c.phase, "paused");
  assert.equal(host.calls.suspend, suspended + 1, "the audio is put back to sleep");
  assert.equal(state(c), before);
});

test("asking again stops an audition; another one replaces it", async () => {
  const { c, host, run, at } = await setup();
  run(1.5);
  await c.audition(0, "G=B");
  run(at() + 1);
  await c.audition(0, "G=C");
  assert.deepEqual(c.snapshot().audition, { index: 0, id: "G=C" });
  run(at() + 1);
  await c.audition(0, "G=C");
  assert.equal(c.snapshot().audition, null);
  assert.equal(c.phase, "playing");
  assert.ok(host.voices.filter((v) => v.id === "b1").every((v) => host.ended.includes(v)));
});

test("whatever the listener does next ends the audition first", async () => {
  const { c, run, at } = await setup();
  run(1.5);
  await c.audition(0, "G=B");
  run(at() + 0.5);
  c.choose(0, "G=B");
  assert.equal(c.snapshot().audition, null);
  assert.equal(c.phase, "playing");
  assert.equal(c.sync.groups.G, "B", "the pick is made where the session stood");
  run(at() + 3);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  await c.audition(1, c.snapshot().entries[1].options.find((o) => o.kind === "input").id);
  await c.playPause();
  assert.equal(c.snapshot().audition, null);
  assert.equal(c.phase, "playing", "Play during an audition goes back to the log");
  await c.audition(1, c.snapshot().entries[1].options.find((o) => o.kind === "input").id);
  await c.pause();
  assert.equal(c.phase, "paused");
  assert.equal(c.sounding, false);
});

test("an audition from an earlier row plays from where a pick there would be made", async () => {
  const { c, host, run, at } = await setup();
  run(12);
  assert.deepEqual(ids(c), ["a1", "a2"]);
  const before = state(c);
  await c.audition(0, "G=D");
  run(at() + 4);
  assert.ok(voicesOf(host, "d1").length, "the piece that row's change leads to");
  assert.equal(state(c), before);
  run(at() + 12);
  assert.equal(c.phase, "playing");
  assert.equal(c.snapshot().current.index, 1, "back in the piece that was playing");
});

test("continue, finish and unknown options are nothing to audition", async () => {
  const { c, run } = await setup();
  run(1);
  await c.audition(0, "continue");
  await c.audition(5, "G=B");
  assert.equal(c.snapshot().audition, null);
  assert.equal(c.phase, "playing");
});
