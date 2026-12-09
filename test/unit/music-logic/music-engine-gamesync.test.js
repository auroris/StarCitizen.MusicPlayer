// Game sync merging and parameter glides of the music engine, without an
// engine; and the catalog's keyed random sources and glide crossings.
import test from "node:test";
import assert from "node:assert/strict";
import { RATE, glideCrossing, keyed } from "../../../src/music-logic/engine/catalog.ts";
import {
  cloneSync,
  glide,
  glideSteps,
  nextSync,
  planChanges,
  sameSync,
  stepGlides,
  syncChanged,
} from "../../../src/music-logic/engine/gamesync.ts";
import { glideValue } from "../../../src/audio/wwise.ts";

const settings = (ramps) => ({ parameters: { P: 0 }, ...(ramps && { ramps: { P: ramps } }) });
const thresholds = (id) => (id === "P" ? [30, 50, 80] : []);
const linear = (from, to, start = 0, end = RATE) => ({ from, to, start, end, curve: "Linear" });

test("nextSync merges a change: strings for groups, numbers for parameters, null clears", () => {
  const before = { groups: { G: "A", H: "X" }, parameters: { P: 10, Q: 2 } };
  const next = nextSync(before, { groups: { G: "B", H: null, I: 3 }, parameters: { P: 20, Q: null } });
  assert.deepEqual(next, { groups: { G: "B", I: 3 }, parameters: { P: 20 } });
  assert.deepEqual(before, { groups: { G: "A", H: "X" }, parameters: { P: 10, Q: 2 } }, "not changed in place");
  assert.deepEqual(nextSync(before, { groups: { G: "" } }).groups, { H: "X" }, "an empty group value clears it");
  assert.deepEqual(nextSync(before, {}), before);
  assert.deepEqual(nextSync(before, { groups: null, parameters: null }), before);
  assert.deepEqual(cloneSync(undefined), { groups: {}, parameters: {} });
});

test("syncChanged: a value differs, or a moving parameter is given a transition", () => {
  const s = { groups: { G: "A" }, parameters: { P: 10 } };
  assert.equal(syncChanged(s, cloneSync(s), {}), false);
  assert.equal(syncChanged(s, nextSync(s, { groups: { G: "B" } }), {}), true);
  assert.equal(syncChanged(s, cloneSync(s), { P: linear(0, 10) }, { P: { transitionMs: 0 } }), true, "retargets the glide");
  assert.equal(syncChanged(s, cloneSync(s), { Q: linear(0, 10) }, { P: {} }), false, "another parameter's glide");
  assert.equal(sameSync({ groups: { G: "A" }, parameters: {} }, { groups: { G: "A" }, parameters: { P: 0 } }), false);
});

test("glide: along a transition's curve, by authored interpolation, or at once", () => {
  const at = (how, ramps, glides = {}, sync = { groups: {}, parameters: {} }) =>
    glide("P", 100, how, { now: 4800, sync, glides, settings: settings(ramps) });
  assert.deepEqual(at({ transitionMs: 500 }), { from: 0, to: 100, start: 4800, end: 28800, curve: "Linear" });
  assert.deepEqual(at({ transitionMs: 500, curve: "SCurve" }).curve, "SCurve");
  assert.equal(at({}), null, "no ramp: at once");
  assert.deepEqual(at({}, { type: "SlewRate", up: 50, down: 50 }), { from: 0, to: 100, start: 4800, end: 4800 + 2 * RATE, curve: "Linear" });
  assert.deepEqual(at({}, { type: "FilteringOverTime", up: 2, down: 1 }), { from: 0, to: 100, start: 4800, end: 4800 + 2 * RATE, filter: true });
  assert.equal(at({ bypass: true }, { type: "SlewRate", up: 50, down: 50 }), null, "bypass");
  assert.equal(at({ transitionMs: 500 }, null, {}, { groups: {}, parameters: { P: 100 } }), null, "already there");
  const moving = at({ transitionMs: 500 }, null, { P: linear(0, 50, 0, 9600) });
  assert.equal(moving.from, 25, "from where the glide has got to");
});

test("glideSteps: the threshold crossings before the end, then the end", () => {
  const g = linear(0, 100);
  const steps = glideSteps([30, 50, 80], g);
  assert.deepEqual(steps, [14400, 24000, 38400, RATE]);
  assert.deepEqual(glideSteps([30, 50, 80], linear(40, 60)), [24000, RATE], "only the thresholds it crosses");
  assert.deepEqual(glideSteps([100], g), [RATE], "a crossing at the end is the end");
  assert.deepEqual(glideSteps([], linear(100, 0)), [RATE]);
  assert.deepEqual(glideSteps([30, 50, 80], linear(100, 0)), [9601, 24001, 33601, RATE], "falling: the first sample below");
});

test("planChanges lists group then parameter changes and plans glides in place", () => {
  const before = { groups: { G: "A" }, parameters: {} },
    next = nextSync(before, { groups: { G: "B", H: "X" }, parameters: { P: 100 } }),
    glides = {};
  const changes = planChanges(before, next, glides, { P: { transitionMs: 1000 } }, { now: 0, settings: settings(), thresholds });
  assert.deepEqual(changes, [
    { type: "group", id: "G", before: "A", after: "B" },
    { type: "group", id: "H", before: null, after: "X" },
    { type: "parameter", id: "P", before: null, after: 100, glide: linear(0, 100) },
  ]);
  assert.deepEqual(glides, { P: { ...linear(0, 100), steps: [14400, 24000, 38400, RATE] } });
  assert.deepEqual(before, { groups: { G: "A" }, parameters: {} }, "before is left alone");
});

test("planChanges: retargeting mid-glide, arriving at once, and no-ops", () => {
  const base = { groups: {}, parameters: { P: 100 } },
    opts = { now: RATE / 2, settings: settings(), thresholds };
  // Same target, new transition: listed, from the value reached.
  const glides = { P: { ...linear(0, 100), steps: [RATE] } };
  const again = planChanges(base, cloneSync(base), glides, { P: { transitionMs: 2000 } }, opts);
  assert.deepEqual(again, [{ type: "parameter", id: "P", before: 100, after: 100, glide: { from: 50, to: 100, start: RATE / 2, end: RATE / 2 + 2 * RATE, curve: "Linear" } }]);
  assert.deepEqual(glides.P.steps, [81600, 120000], "from 50 it crosses 80 only");
  // A new value without a transition or ramp: at once, the glide goes.
  const down = planChanges(base, nextSync(base, { parameters: { P: 20 } }), glides, {}, opts);
  assert.deepEqual(down, [{ type: "parameter", id: "P", before: 100, after: 20 }]);
  assert.deepEqual(glides, {});
  // Nothing different, nothing moving.
  assert.deepEqual(planChanges(base, cloneSync(base), {}, {}, opts), []);
  assert.deepEqual(planChanges(base, cloneSync(base), {}, { P: { transitionMs: 500 } }, opts), [], "a transition for a parameter at rest");
  // Reset to the default along a ramp.
  const ramped = {};
  const reset = planChanges(base, nextSync(base, { parameters: { P: null } }), ramped, {}, { ...opts, settings: settings({ type: "SlewRate", up: 100, down: 100 }) });
  assert.deepEqual(reset[0].glide, { from: 100, to: 0, start: RATE / 2, end: RATE / 2 + RATE, curve: "Linear" });
  assert.deepEqual(ramped.P.steps.length, 4, "crosses 80, 50 and 30, then ends");
});

test("planChanges keeps the glides object's key order", () => {
  const glides = { A: { ...linear(0, 1), steps: [RATE] }, P: { ...linear(0, 100), steps: [RATE] }, Z: { ...linear(0, 1), steps: [RATE] } };
  const sync = { groups: {}, parameters: { A: 1, P: 100, Z: 1 } };
  planChanges(sync, nextSync(sync, { parameters: { P: 60 } }), glides, { P: { transitionMs: 100 } }, { now: 0, settings: {}, thresholds });
  assert.deepEqual(Object.keys(glides), ["A", "P", "Z"]);
});

test("stepGlides drops the steps due and the glides that arrived", () => {
  const glides = { P: { ...linear(0, 100), steps: [14400, 24000, RATE] }, Q: { ...linear(0, 1, 0, 30000), steps: [30000] } };
  assert.equal(stepGlides(glides, 10000), false);
  assert.equal(stepGlides(glides, 24000), true);
  assert.deepEqual(glides.P.steps, [RATE]);
  assert.equal(stepGlides(glides, 30000), true);
  assert.deepEqual(Object.keys(glides), ["P"], "Q arrived");
  assert.equal(stepGlides(glides, RATE), true);
  assert.deepEqual(glides, {});
});

test("keyed random sources depend on seed and key only", () => {
  const draws = (seed, key) => {
    const r = keyed(seed, key);
    return [r(), r(), r(), r()];
  };
  assert.deepEqual(draws(1, "t|MUSIC|0|a1"), draws(1, "t|MUSIC|0|a1"));
  assert.notDeepEqual(draws(1, "t|MUSIC|0|a1"), draws(2, "t|MUSIC|0|a1"));
  assert.notDeepEqual(draws(1, "t|MUSIC|0|a1"), draws(1, "t|MUSIC|1|a1"));
  assert.ok(draws(7, "x").every((x) => x >= 0 && x < 1));
  assert.deepEqual(draws(3, "m|MUSIC|42|d"), [0.6259382641874254, 0.7676449727732688, 0.8633184132631868, 0.1265056210104376], "pinned: saved logs replay these");
});

test("glideCrossing finds the first sample at the level, or null", () => {
  for (const g of [linear(0, 100), linear(100, 0), { from: 0, to: 100, start: 0, end: RATE, filter: true }, { ...linear(0, 100), curve: "SCurve" }])
    for (const level of [30, 50, 80]) {
      const t = glideCrossing(g, level);
      const side = glideValue(g, g.start) >= level;
      assert.ok(t > g.start && t <= g.end);
      assert.notEqual(glideValue(g, t) >= level, side, "reached at t");
      assert.equal(glideValue(g, t - 1) >= level, side, "not before");
    }
  assert.equal(glideCrossing(linear(0, 20), 50), null, "never reached");
  assert.equal(glideCrossing(linear(60, 100), 50), null, "already past");
});
