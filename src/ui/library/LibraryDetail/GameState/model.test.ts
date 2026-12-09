import test from "node:test";
import assert from "node:assert/strict";
import { changedSync, defaultText, stateOptions } from "./model.ts";

test("a change sets or clears one group or parameter and leaves the given state alone", () => {
  const sync = { groups: { 1: 10 }, parameters: { 2: 0.5 } };
  assert.deepEqual(changedSync(sync, "groups", 1, 11), { groups: { 1: 11 }, parameters: { 2: 0.5 } });
  assert.deepEqual(changedSync(sync, "parameters", 2, undefined), { groups: { 1: 10 }, parameters: {} });
  assert.deepEqual(sync, { groups: { 1: 10 }, parameters: { 2: 0.5 } });
});

test("a state's options start with None; a state set or started from elsewhere is added by its name", () => {
  const states = [[10, "Calm"], [11, "Combat"]] as const;
  const clean = (name: string) => name.toUpperCase();
  assert.deepEqual(stateOptions(states, [10, 10], {}, clean), [["", "None"], ["10", "CALM"], ["11", "COMBAT"]]);
  assert.deepEqual(stateOptions(states, [12, undefined], { 12: "Docked" }, clean).at(-1), ["12", "DOCKED"]);
  assert.deepEqual(stateOptions(states, [undefined, 13], undefined, clean).at(-1), ["13", "STATE 13"]);
  assert.deepEqual(stateOptions(states, [12, 12], {}, clean).length, 4, "once each");
});

test("a default is given to four significant digits", () => {
  assert.equal(defaultText(0.123456), "0.1235");
  assert.equal(defaultText(50), "50");
});
