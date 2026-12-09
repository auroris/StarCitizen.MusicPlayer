import test from "node:test";
import assert from "node:assert/strict";
import { tabStep } from "./model.ts";

test("Home and End go to the ends; the arrows wrap; other keys move nothing", () => {
  assert.equal(tabStep("ArrowLeft", 0, 3), 2);
  assert.equal(tabStep("ArrowRight", 2, 3), 0);
  assert.equal(tabStep("ArrowRight", 0, 3), 1);
  assert.equal(tabStep("End", 0, 3), 2);
  assert.equal(tabStep("Home", 2, 3), 0);
  assert.equal(tabStep("Enter", 1, 3), null);
});
