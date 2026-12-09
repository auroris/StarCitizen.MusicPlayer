import test from "node:test";
import assert from "node:assert/strict";
import { LOOP_MS, startAppLoop } from "../../../src/ui/app-loop.ts";

test("the app loop ticks every 80 ms and reports a failing tick without stopping", () => {
  let tick, every;
  const errors = [];
  let n = 0;
  const id = startAppLoop({
    step: () => {
      n++;
      if (n === 2) throw Error("boom");
      if (n === 3) throw "plain";
    },
    onError: (message) => errors.push(message),
    setInterval: (fn, ms) => ((tick = fn), (every = ms), 7),
  });
  assert.deepEqual([id, every, LOOP_MS], [7, 80, 80]);
  tick();
  tick();
  tick();
  tick();
  assert.equal(n, 4);
  assert.deepEqual(errors, ["boom", "plain"]);
});
