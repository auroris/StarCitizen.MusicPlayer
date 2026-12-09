import test from "node:test";
import assert from "node:assert/strict";
import { checkOptions, isChosen } from "./model.ts";

test("segmented choices require two or more options", () => {
  assert.throws(() => checkOptions([["a", "A"]]), RangeError);
  assert.doesNotThrow(() => checkOptions([["a", "A"], ["b", "B"]]));
});

test("a single choice is one id; several are a list, which may be empty", () => {
  assert.equal(isChosen("a", "a"), true);
  assert.equal(isChosen("ab", "a"), false);
  assert.equal(isChosen(["a", "c"], "c"), true);
  assert.equal(isChosen([], "a"), false);
});
