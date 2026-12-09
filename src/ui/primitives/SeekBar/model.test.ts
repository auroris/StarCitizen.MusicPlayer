import test from "node:test";
import assert from "node:assert/strict";
import { playedFill, seekMax, timeLabel } from "./model.ts";

test("a seek bar shows position and length as m:ss, and paints the played part", () => {
  assert.equal(timeLabel(17, 60), "0:17 / 1:00");
  assert.equal(timeLabel(-1, 61.9), "0:00 / 1:01");
  assert.equal(playedFill(15, 60), "25% 4px, 100% 4px");
  assert.equal(playedFill(3, 0), "0% 4px, 100% 4px");
  assert.equal(seekMax(NaN), "0");
  assert.equal(seekMax(-2), "0");
});
