import test from "node:test";
import assert from "node:assert/strict";
import { meterLevel } from "./model.ts";

test("level meters cap their fill and clear hot and clip states as peaks fall", () => {
  for (const [peak, height, hot, clip] of [
    [0.8, "80%", true, false], [1, "100%", false, true],
    [1.5, "100%", false, true], [0, "0%", false, false], [-1, "0%", false, false],
  ] as const) assert.deepEqual(meterLevel(peak), { height, hot, clip }, "peak " + peak);
});
