// Gain envelopes of music voices: breakpoints, fades and cuts.
import test from "node:test";
import assert from "node:assert/strict";
import { shape } from "../../../src/audio/wwise.ts";
import * as catalog from "../../../src/music-logic/engine/catalog.ts";
import {
  before,
  cut,
  fadeIn,
  fadeOutFrom,
  fadePoints,
  rampOut,
  silenceFrom,
  startFrom,
  tailFade,
  valueAt,
} from "../../../src/music-logic/engine/envelope.ts";

const CURVES = ["Linear", "Log3", "Sine", "Log1", "InvSCurve", "SCurve", "Exp1", "SineRecip", "Exp3", "Constant"];
const sorted = (points) => points.every((p, i) => i === 0 || points[i - 1][0] <= p[0]);
const inRange = (points) => points.every(([, g]) => g >= 0 && g <= 1);
// A voice of 10000 samples from 1000, exit cue at 9000.
const voice = (o = {}) => ({ start: 1000, endAt: 11000, stopAt: 11000, exitAt: 9000, points: [[1000, 1, true]], fadeOutAt: null, ...o });
const fade = (time, offset = 0, curve = "Linear", postExit = true) => ({ time, offset, curve, postExit });

test("the catalog still exports the envelope helpers", () => {
  assert.equal(catalog.valueAt, valueAt);
  assert.equal(catalog.fadePoints, fadePoints);
});

test("valueAt holds before and between jumps and ramps into non-jump points", () => {
  const points = [[100, 0.5, true], [200, 0, true], [300, 1, false], [400, 0.25, true]];
  assert.equal(valueAt([], 50), 1);
  assert.equal(valueAt(points, 50), 1, "1 before the first point");
  assert.equal(valueAt(points, 100), 0.5);
  assert.equal(valueAt(points, 199), 0.5, "held up to a jump");
  assert.equal(valueAt(points, 200), 0);
  assert.equal(valueAt(points, 250), 0.5, "linear between");
  assert.equal(valueAt(points, 300), 1);
  assert.equal(valueAt(points, 399), 1);
  assert.equal(valueAt(points, 400), 0.25);
  assert.equal(valueAt(points, 1e9), 0.25);
  assert.equal(valueAt([[100, 0, true], [100, 1, false]], 100), 1, "the last point at a time wins");
});

test("fadePoints: 16 sorted linear pieces between the two gains, along every curve", () => {
  for (const curve of CURVES)
    for (const [from, to] of [[0, 1], [1, 0], [0.3, 0.8], [0.8, 0]]) {
      const points = [];
      fadePoints(points, 1000, 4800, from, to, curve, shape);
      assert.equal(points.length, 17, curve);
      assert.deepEqual(points[0], [1000, from, true]);
      const [t, g, jump] = points.at(-1);
      assert.deepEqual([t, jump], [5800, false], curve);
      assert.equal(g, to, curve + ": arrives exactly");
      assert.ok(sorted(points) && inRange(points), curve);
      const gains = points.map(([, g]) => g);
      assert.ok(gains.every((g, i) => i === 0 || (to > from ? g >= gains[i - 1] : g <= gains[i - 1])), curve + ": monotonic");
      // Continuous: every point's own time reads its gain.
      for (const [t, g] of points.slice(1)) assert.ok(Math.abs(valueAt(points, t) - g) < 1e-12, curve);
    }
  // A curve is the fraction of the way from the first gain to the second,
  // whichever is higher: Wwise's constant-power pair is Sine in, SineRecip out.
  const mid = (from, to, curve) => {
    const points = [];
    fadePoints(points, 0, 1600, from, to, curve, shape);
    return points[8][1];
  };
  const power = Math.SQRT1_2;
  assert.ok(Math.abs(mid(0, 1, "Sine") - power) < 1e-12);
  assert.ok(Math.abs(mid(1, 0, "SineRecip") - power) < 1e-12, "a SineRecip fade-out holds its level, then falls");
  assert.ok(Math.abs(mid(1, 0, "Sine") - (1 - power)) < 1e-12);
  assert.ok(Math.abs(mid(1, 0, "Exp3") - 0.875) < 1e-12, "an Exp3 fade-out starts slowly");
  assert.ok(Math.abs(mid(0.8, 0.2, "Log3") - (0.8 - 0.6 * 0.875)) < 1e-12);
  const odd = [];
  fadePoints(odd, 0, 1000 / 3, 0, 1, "Linear", shape);
  assert.ok(odd.every(([t]) => Number.isInteger(t)), "times stay integer samples");
  const none = [];
  fadePoints(none, 500, 0, 1, 0, "Linear", shape);
  assert.deepEqual(none, [[500, 1, true], [500, 0, true]], "no duration: a jump");
});

test("point helpers: before, startFrom, silenceFrom, rampOut, fadeOutFrom", () => {
  const points = [[0, 0, true], [1000, 1, false]];
  assert.deepEqual(before(points, 1000), [[0, 0, true]]);
  assert.deepEqual(startFrom(points, 500), [[500, 0.5, true], [1000, 1, false]]);
  assert.deepEqual(silenceFrom(points, 500), [[0, 0, true], [500, 0.5, false], [500, 0, true]]);
  assert.deepEqual(rampOut(points, 500, 800), [[0, 0, true], [500, 0.5, false], [800, 0, false]]);
  const out = fadeOutFrom(points, 500, 1600, "Linear");
  assert.deepEqual(out.slice(0, 2), [[0, 0, true], [500, 0.5, true]]);
  assert.deepEqual(out.at(-1), [2100, 0, false]);
  assert.equal(out.length, 18);
});

test("fadeIn rises from the fade's start; the part before the voice's start is left out", () => {
  const v = voice();
  fadeIn(v, 2000, fade(1600));
  assert.deepEqual(v.points.slice(0, 2), [[1000, 0, true], [2000, 0, true]], "silent before the fade");
  assert.deepEqual(v.points.at(-1), [3600, 1, false]);
  const early = voice();
  fadeIn(early, 0, fade(1600, 200));
  assert.deepEqual(early.points[0], [1000, valueAt(early.points, 1000), true]);
  assert.ok(Math.abs(early.points[0][1] - 0.5) < 1e-12, "already half way at the start");
  assert.ok(early.points.slice(1).every(([t]) => t > 1000));
  for (const [anchor, params] of [[2000, fade(0)], [2000, null], [0, fade(500)]]) {
    const same = voice();
    fadeIn(same, anchor, params);
    assert.deepEqual(same.points, [[1000, 1, true]], "nothing to fade");
  }
});

test("cut with a fade: from the offset end, stop not later than the end of the piece", () => {
  const v = voice();
  cut(v, 5000, fade(1600, 400));
  assert.equal(v.fadeOutAt, 3800);
  assert.equal(v.stopAt, 5400);
  assert.deepEqual(v.points.at(-1), [5400, 0, false]);
  assert.ok(sorted(v.points) && inRange(v.points));
  const tail = voice();
  cut(tail, 10500, fade(1000, 1000));
  assert.equal(tail.stopAt, 11000, "never past the piece's end");
  const late = voice({ stopAt: 4000 });
  cut(late, 6000, fade(1000));
  assert.deepEqual(late, voice({ stopAt: 4000 }), "a fade starting after the stop changes nothing");
  const head = voice();
  cut(head, 1500, fade(2000));
  assert.equal(head.points[0][0], 1000, "begins at the start");
  assert.ok(head.points.every(([t]) => t >= 1000));
});

test("cut without a fade: at B, or after the exit cue with post-exit", () => {
  const v = voice();
  cut(v, 5000, fade(0));
  assert.equal(v.stopAt, 5000);
  assert.deepEqual(v.points, [[1000, 1, true], [5000, 0, true]]);
  const post = voice({ stopAt: 10000 });
  cut(post, 9000, fade(0), true);
  assert.equal(post.stopAt, 10000, "post-exit plays to the end of the piece (not past an earlier stop)");
  const ends = voice();
  cut(ends, 9000, fade(0, 0, "Linear", false), true);
  assert.equal(ends.stopAt, 9000);
  const before = voice();
  cut(before, 500, fade(0));
  assert.equal(before.stopAt, 1000, "stop is never before the start");
});

test("cutting again at the same point changes nothing; a later cut never extends the voice", () => {
  for (const params of [fade(0), fade(1600), fade(1600, 400, "SCurve"), fade(800, -300, "Exp3")]) {
    const v = voice();
    cut(v, 5000, params);
    const once = structuredClone(v);
    cut(v, 5000, params);
    assert.deepEqual(v, once, "idempotent");
    cut(v, 8000, params);
    assert.ok(v.stopAt <= once.stopAt, "monotone");
    cut(v, 3000, params);
    assert.ok(v.stopAt <= once.stopAt && v.stopAt >= v.start);
    assert.ok(sorted(v.points) && inRange(v.points));
  }
});

test("tailFade fades what sounds out from now", () => {
  const v = voice({ points: [[1000, 0, true], [2000, 1, false]] });
  const { points, stopAt } = tailFade(v, 1500, 960);
  assert.equal(stopAt, 2460);
  assert.deepEqual(points.slice(0, 2), [[1000, 0, true], [1500, 0.5, true]]);
  assert.deepEqual(points.at(-1), [2460, 0, false]);
  assert.equal(tailFade(voice({ stopAt: 2000 }), 1500, 960).stopAt, 2000, "never later than its stop");
  assert.deepEqual(tailFade(v, 1500, 960, null), tailFade(v, 1500, 960, "Linear"), "linear by default");
  assert.deepEqual(v.points, [[1000, 0, true], [2000, 1, false]], "the voice is not changed");
});

test("silenceFrom keeps the gain reached just before t: a hard cut is not turned into a fade", () => {
  const v = voice();
  cut(v, 5000, fade(0));
  assert.deepEqual(silenceFrom(v.points, v.stopAt), [[1000, 1, true], [5000, 1, false], [5000, 0, true]]);
  // A ramp that ends at t still arrives; a jump at t is the cut itself.
  assert.deepEqual(silenceFrom([[0, 0, true], [1000, 1, false]], 1000), [[0, 0, true], [1000, 1, false], [1000, 0, true]]);
  assert.deepEqual(silenceFrom([[0, 1, true], [500, 0.5, true], [1000, 0, false]], 500), [[0, 1, true], [500, 1, false], [500, 0, true]]);
  const faded = voice();
  cut(faded, 5000, fade(1600));
  assert.deepEqual(silenceFrom(faded.points, faded.stopAt).slice(-2), [[5000, 0, false], [5000, 0, true]]);
});
