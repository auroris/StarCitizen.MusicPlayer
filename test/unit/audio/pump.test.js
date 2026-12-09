import test from "node:test";
import assert from "node:assert/strict";
import { PUMP_MS, startPump } from "../../../src/audio/pump.ts";

test("the pump steps every 80 ms and reports a failing step without stopping", () => {
  let tick, every;
  const errors = [];
  let n = 0;
  const id = startPump({
    step: () => {
      n++;
      if (n === 2) throw Error("boom");
      if (n === 3) throw "plain";
    },
    onError: (message) => errors.push(message),
    setInterval: (fn, ms) => ((tick = fn), (every = ms), 7),
  });
  assert.deepEqual([id, every, PUMP_MS], [7, 80, 80]);
  tick();
  tick();
  tick();
  tick();
  assert.equal(n, 4);
  assert.deepEqual(errors, ["boom", "plain"]);
});
