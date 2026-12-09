import test from "node:test";
import assert from "node:assert/strict";
import { createFrameClock } from "../../../src/ui/frame.ts";

function clock() {
  const frames = [], listeners = [];
  const doc = { hidden: false, addEventListener: (type, fn) => listeners.push(fn) };
  const errors = [];
  const frameClock = createFrameClock({ requestAnimationFrame: (fn) => frames.push(fn), doc, onError: (m) => errors.push(m) });
  const run = () => frames.shift()?.();
  return { frameClock, frames, doc, run, errors, show: () => listeners.forEach((fn) => fn()) };
}

test("the frame clock draws while a drawer moves, and stops when none does", () => {
  const { frameClock, frames, run } = clock();
  let moving = 2, draws = 0;
  frameClock.add(() => (draws++, moving-- > 0));
  assert.equal(frames.length, 1, "adding asks for a frame");
  frameClock.wake();
  assert.equal(frames.length, 1, "one frame at a time");
  run(); run(); run();
  assert.equal(draws, 3);
  assert.equal(frames.length, 0, "nothing moves: no more frames");
  frameClock.wake();
  assert.equal(frames.length, 1);
});

test("a hidden page gets no frames until it is shown again", () => {
  const { frameClock, frames, doc, run, show } = clock();
  let draws = 0;
  frameClock.add(() => (draws++, true));
  doc.hidden = true;
  run();
  assert.equal(draws, 0);
  assert.equal(frames.length, 0);
  frameClock.wake();
  assert.equal(frames.length, 0);
  doc.hidden = false;
  show();
  run();
  assert.equal(draws, 1);
});

test("a drawer that throws is reported and the others still draw", () => {
  const { frameClock, run, errors } = clock();
  let draws = 0;
  frameClock.add(() => { throw Error("boom"); });
  const remove = frameClock.add(() => (draws++, true));
  run();
  assert.deepEqual([errors, draws], [["boom"], 1]);
  remove();
  run();
  assert.equal(draws, 1);
});
