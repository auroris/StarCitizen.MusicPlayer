import test from "node:test";
import assert from "node:assert/strict";
import {
  indexProgress,
  indexTotal,
  indexWeights,
  progressAdvance,
  progressInitial,
  progressStep,
  progressTarget,
} from "../../../src/catalog/index-progress.ts";

test("stage weights fill the bar in order", () => {
  assert.equal(indexTotal, 8);
  const scan = progressAdvance(progressInitial, "scan", 0, 0, 100);
  assert.deepEqual(scan, { stage: "scan", base: 1, measured: null, started: 100 });
  const media = progressAdvance(scan, "desktop_media", 1, 4, 200);
  assert.deepEqual(media, { stage: "desktop_media", base: 5.5, measured: 0.25, started: 200 });
  assert.equal(progressAdvance(media, "unknown", 1, 1, 300), media);
});

test("a repeated stage keeps its start and last measured fraction", () => {
  const a = progressAdvance(progressInitial, "dump", 2, 4, 10);
  const b = progressAdvance(a, "dump", 3, 4, 50);
  assert.deepEqual(b, { stage: "dump", base: 4, measured: 0.75, started: 10 });
  assert.equal(progressAdvance(b, "dump", 0, 0, 60).measured, 0.75);
});

test("the estimate eases towards 94% of a stage and never reaches the next", () => {
  const state = progressAdvance(progressInitial, "scan", 0, 0, 0);
  let last = -Infinity;
  for (let t = 0; t <= 60000; t += 250) {
    const target = progressTarget(state, t);
    assert.ok(target >= last);
    assert.ok(target <= 1 + 3 * 0.94);
    last = target;
  }
  assert.ok(Math.abs(last - (1 + 3 * 0.94)) < 1e-6);
  assert.equal(progressTarget({ ...state, measured: 0.5 }, 1e9), 2.5);
});

test("each frame moves part way towards the target and never back", () => {
  assert.equal(progressStep(2, 1, 1000), 2);
  assert.equal(progressStep(1, 3, 0), 1);
  assert.equal(progressStep(1, 3, -50), 1);
  const value = progressStep(0, 1, 300);
  assert.ok(Math.abs(value - (1 - Math.exp(-1))) < 1e-12);
});

function fakeFrames() {
  let clock = 0,
    next = 1;
  const pending = new Map();
  return {
    now: () => clock,
    raf(callback) {
      pending.set(next, callback);
      return next++;
    },
    caf(handle) {
      pending.delete(handle);
    },
    // Runs one frame `ms` after the last.
    tick(ms) {
      clock += ms;
      const due = [...pending.values()];
      pending.clear();
      for (const callback of due) callback(clock);
    },
    get pending() { return pending.size; },
  };
}

test("the animator climbs monotonically with a fake clock and completes the measured value", () => {
  const frames = fakeFrames();
  const bar = { value: 5, max: 0 };
  const progress = indexProgress(bar, frames);
  assert.deepEqual(bar, { value: 0, max: indexTotal });
  progress.start();
  let last = 0;
  const steps = [["scan", 0, 0], ["scan", 5, 10], ["dump", 1, 1], ["catalog", 2, 2], ["desktop_media", 9, 10], ["desktop_media", 10, 10]];
  for (const [step, done, total] of steps) {
    progress.advance(step, done, total);
    for (let i = 0; i < 40; i++) {
      frames.tick(16);
      assert.ok(bar.value >= last, "never moves back");
      last = bar.value;
    }
  }
  const final = indexWeights.prepare + indexWeights.scan + indexWeights.dump + indexWeights.catalog + indexWeights.desktop_media;
  for (let i = 0; i < 400; i++) frames.tick(16);
  assert.ok(bar.value <= final);
  assert.ok(final - bar.value < 1e-6);
  assert.equal(frames.pending, 1);
  progress.stop();
  assert.equal(frames.pending, 0);
});

test("the estimate never passes the stage's 94% mark while unmeasured", () => {
  const frames = fakeFrames();
  const bar = { value: 0, max: 0 };
  const progress = indexProgress(bar, frames);
  progress.start();
  for (let i = 0; i < 2000; i++) frames.tick(16);
  // Still preparing: weight 1, so at most 0.94.
  assert.ok(bar.value <= 0.94);
  assert.ok(bar.value > 0.93);
  progress.advance("scan", 0, 0);
  for (let i = 0; i < 4000; i++) frames.tick(16);
  assert.ok(bar.value <= 1 + 3 * 0.94);
  assert.ok(bar.value > 1 + 3 * 0.93);
});

test("stop before start is harmless", () => {
  const frames = fakeFrames();
  const progress = indexProgress({ value: 0, max: 0 }, frames);
  assert.doesNotThrow(() => progress.stop());
});
