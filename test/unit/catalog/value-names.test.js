import test from "node:test";
import assert from "node:assert/strict";
import { spaced, valueLabel } from "../../../src/catalog/value-names.ts";
import * as library from "../../../src/catalog/library.ts";

test("value names drop the group's own words and filler, and space the rest", () => {
  assert.equal(valueLabel("MUS_Combat_High", "MUS_Combat"), "High");
  assert.equal(valueLabel("mus_shared_NyxSystem", ""), "Nyx System");
  assert.equal(valueLabel("Music", ""), "Music", "the last word always stays");
  assert.equal(spaced("Cutscene_Inactive"), "Cutscene Inactive");
});

test("the Library still exports the same name helpers", () => {
  assert.equal(library.valueLabel, valueLabel);
  assert.equal(library.spaced, spaced);
});
