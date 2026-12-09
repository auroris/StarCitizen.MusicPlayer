// Voice records per playback epoch (music-session-voices.js), on plain
// records: no engine, no session.
import test from "node:test";
import assert from "node:assert/strict";
import { clip, fadeStart, natural, present, shift } from "../../../src/music-logic/session/voices.ts";

// A voice from 100 to 1000 whose exit cue is at 800, cut there by a fade.
const voice = (o = {}) => ({
  id: "v1",
  segment: "a1",
  origin: 100,
  start: 100,
  offset: 0,
  entryAt: 200,
  exitAt: 800,
  stopAt: 900,
  endAt: 1000,
  fadeOutAt: 800,
  points: [[100, 1, true], [800, 1, true], [900, 0, false]],
  ...o,
});
const epoch = (o = {}) => ({ n: 3, from: 0, offset: 10, ...o });

test("fadeStart finds where an envelope starts fading out to silence", () => {
  const cases = [
    [[], null, "no points"],
    [[[0, 1, true]], null, "ends audible"],
    [[[0, 1, true], [10, 0, true]], null, "a jump to silence is a cut, not a fade"],
    [[[0, 1, true], [10, 1, true], [20, 0, false]], 10, "the last jump point before the ramp"],
    [[[0, 1, true], [5, 0.5, false], [20, 0, false]], 0, "ramps after the last jump"],
    [[[5, 1, false], [20, 0, false]], null, "no jump point at all"],
  ];
  for (const [points, expected, msg] of cases) assert.equal(fadeStart(points), expected, msg);
});

test("natural keeps a voice that already plays to its end as it is", () => {
  const v = voice({ stopAt: 1000, fadeOutAt: null });
  assert.equal(natural(v), v, "the same object");
});

test("natural drops the exit fade and plays on to the piece's end", () => {
  const r = natural(voice());
  assert.equal(r.stopAt, 1000);
  assert.deepEqual(r.points, [[100, 1, true]], "points from the fade on are dropped");
  assert.equal(voice().stopAt, 900, "the input is not changed");
});

test("natural cuts at the exit cue when there is no fade, and keeps a full gain when nothing is left", () => {
  const cut = natural(voice({ fadeOutAt: null, points: [[100, 1, true], [850, 0, true]] }));
  assert.deepEqual([cut.stopAt, cut.points], [1000, [[100, 1, true]]]);
  const empty = natural(voice({ points: [[800, 1, true]] }));
  assert.deepEqual(empty.points, [[100, 1, true]], "one full-gain point at the start");
  // A fade-out point at the end with stopAt already at endAt still counts.
  const faded = natural(voice({ stopAt: 1000 }));
  assert.equal(faded.stopAt, 1000);
  assert.deepEqual(faded.points, [[100, 1, true]]);
});

test("clip starts a voice part-way, with its gain at that moment", () => {
  const r = clip(voice({ points: [[100, 1, true], [500, 0, false]] }), 300);
  assert.equal(r.start, 300);
  assert.equal(r.offset, 200, "the source is read 200 samples in");
  assert.deepEqual(r.points, [[300, 0.5, true], [500, 0, false]], "halfway down the ramp, as a jump, then the rest");
  const later = clip(voice(), 300);
  assert.deepEqual(later.points, [[300, 1, true], [800, 1, true], [900, 0, false]], "later points kept");
  assert.equal(later.origin, 100, "the origin stays");
});

test("shift moves every time onto the epoch's clock and prefixes the id with it", () => {
  const r = shift(voice(), epoch());
  assert.deepEqual(
    [r.id, r.origin, r.start, r.entryAt, r.exitAt, r.stopAt, r.endAt, r.offset],
    ["3:v1", 110, 110, 210, 810, 910, 1010, 0],
  );
  assert.deepEqual(r.points, [[110, 1, true], [810, 1, true], [910, 0, false]]);
  assert.ok(!("swaps" in r), "none to move");
  // A switch track's swaps move with it.
  const swap = { track: "t", take: 1, at: 400, heard: 300, in: [[300, 0, true], [400, 1, false]], out: [[400, 1, true], [400, 0, true]] };
  assert.deepEqual(shift({ ...voice(), swaps: [swap] }, epoch()).swaps, [
    { track: "t", take: 1, at: 410, heard: 310, in: [[310, 0, true], [410, 1, false]], out: [[410, 1, true], [410, 0, true]] },
  ]);
});

test("present shifts voices that start within the epoch as they are", () => {
  const out = present([voice()], epoch());
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].id, out[0].start, out[0].stopAt], ["3:v1", 110, 910]);
});

test("present leaves out silent voices and those before the floor", () => {
  assert.deepEqual(present([voice({ silent: true })], epoch()), []);
  assert.deepEqual(present([voice()], epoch(), { floor: 101 }), []);
  assert.equal(present([voice()], epoch(), { floor: 100 }).length, 1, "the floor itself is kept");
});

test("present resumes voices that started before the epoch part-way, unless rung out or skipped", () => {
  const [r] = present([voice()], epoch({ from: 300 }));
  assert.deepEqual([r.start, r.offset], [310, 200]);
  assert.deepEqual(present([voice()], epoch({ from: 900 })), [], "stopped at the epoch's start");
  assert.deepEqual(present([voice()], epoch({ from: 300, skip: new Set(["v1"]) })), [], "skipped by id");
  assert.equal(present([voice()], epoch({ from: 100, skip: new Set(["v1"]) })).length, 1, "skip only applies to voices begun before");
});

test("present under a Finish cut leaves out what enters at or after the exit cue and plays the chosen piece out", () => {
  const cut = { voice: "v1", exitAt: 800 };
  const next = voice({ id: "v2", start: 700, entryAt: 800 });
  const before = voice({ id: "v3", start: 150, entryAt: 799 });
  const out = present([voice(), next, before], epoch(), { cut });
  assert.deepEqual(out.map((r) => r.id), ["3:v1", "3:v3"]);
  assert.equal(out[0].stopAt, 1010, "the chosen piece is natural, to its end");
  assert.equal(out[1].stopAt, 910, "others keep their envelope");
});

test("present with a cut uses the natural stop when deciding whether a voice rang out", () => {
  const cut = { voice: "v1", exitAt: 800 };
  // Stopped at 900 as scheduled, but played out it goes to 1000.
  const [r] = present([voice()], epoch({ from: 950 }), { cut });
  assert.deepEqual([r.start, r.stopAt], [960, 1010]);
});
