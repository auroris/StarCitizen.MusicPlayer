// The envelope trims the session and host make with the shared helpers of
// music-engine-envelope.js, checked against the inline forms they replaced.
import test from "node:test";
import assert from "node:assert/strict";
import { before, rampOut, silenceFrom, startFrom, valueAt } from "../../../src/music-logic/engine/envelope.ts";
import { clip, natural } from "../../../src/music-logic/session/voices.ts";

const ENVELOPES = [
  [],
  [[1000, 1, true]],
  [[0, 0, true], [1000, 1, false]],
  [[100, 0.5, true], [200, 0, true], [300, 1, false], [400, 0.25, true]],
  [[100, 0, true], [100, 1, false], [500, 0, false]],
  [[1000, 1, true], [5000, 1, false], [5000, 0.4, true], [6000, 0, false]],
];
const TIMES = [-1, 0, 50, 100, 150, 200, 250, 300, 400, 500, 999, 1000, 1001, 5000, 5500, 6000, 1e7];

const inline = {
  clip: (points, t) => [[t, valueAt(points, t), true], ...points.filter(([at]) => at > t)],
  natural: (points, t) => points.filter(([at]) => at < t),
  host: (points, t) => [...points.filter(([at]) => at < t), [t, valueAt(points, t), false], [t, 0, true]],
  audition: (points, a, b) => [...points.filter(([at]) => at < a), [a, valueAt(points, a), false], [b, 0, false]],
};

test("startFrom, before and silenceFrom match the trims they replaced at every time", () => {
  for (const points of ENVELOPES)
    for (const t of TIMES) {
      const at = JSON.stringify(points) + " @ " + t;
      assert.deepEqual(startFrom(points, t), inline.clip(points, t), "startFrom " + at);
      assert.deepEqual(before(points, t), inline.natural(points, t), "before " + at);
      // Except where a jump sits at t: the gain held up to t is kept, not the
      // gain after the jump (a hard cut stays a cut).
      const jumpAt = points.findIndex(([p, , j]) => p === t && j);
      const host = inline.host(points, t);
      if (jumpAt >= 0) host.at(-2)[1] = valueAt(points.slice(0, jumpAt), t);
      assert.deepEqual(silenceFrom(points, t), host, "silenceFrom " + at);
    }
});

test("rampOut matches the audition's end fade", () => {
  for (const points of ENVELOPES)
    for (const a of TIMES)
      for (const b of [a, a + 1, a + 24000])
        assert.deepEqual(rampOut(points, a, b), inline.audition(points, a, b), JSON.stringify(points) + " " + a + "→" + b);
});

test("clip starts a voice part-way with the gain reached there", () => {
  const v = { id: "a", start: 1000, offset: 0, stopAt: 9000, endAt: 9000, points: [[1000, 0, true], [3000, 1, false]] };
  const r = clip(v, 2000);
  assert.deepEqual([r.start, r.offset], [2000, 1000]);
  assert.deepEqual(r.points, [[2000, 0.5, true], [3000, 1, false]]);
  assert.deepEqual(v.points, [[1000, 0, true], [3000, 1, false]], "the voice is left alone");
});

test("natural drops the exit fade or cut, keeping the envelope before it", () => {
  const base = { start: 1000, exitAt: 8000, endAt: 10000 };
  const table = [
    // [voice, expected points, expected stopAt, same object]
    [{ ...base, stopAt: 10000, fadeOutAt: null, points: [[1000, 1, true]] }, null, 10000, true],
    [{ ...base, stopAt: 9000, fadeOutAt: 7000, points: [[1000, 1, true], [7000, 1, true], [9000, 0, false]] }, [[1000, 1, true]], 10000],
    [{ ...base, stopAt: 8000, fadeOutAt: null, points: [[1000, 1, true], [8000, 0, true]] }, [[1000, 1, true]], 10000],
    [{ ...base, stopAt: 8000, fadeOutAt: null, points: [[8000, 0, true]] }, [[1000, 1, true]], 10000],
    [{ ...base, stopAt: 10000, fadeOutAt: 500, points: [[500, 1, true], [1000, 0, false]] }, [[1000, 1, true]], 10000],
  ];
  for (const [v, points, stopAt, same] of table) {
    const r = natural(v);
    if (same) assert.equal(r, v);
    else assert.deepEqual(r.points, points);
    assert.equal(r.stopAt, stopAt);
  }
});
