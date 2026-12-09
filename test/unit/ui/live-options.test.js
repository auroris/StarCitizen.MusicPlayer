import test from "node:test";
import assert from "node:assert/strict";
import { clampTo, needsLabel, optionSections, shownIndex, windowKey } from "../../../src/ui/live/MusicLogic/WhereNext/model.ts";

const need = (name, valueName) => ({ group: name, name, value: valueName, valueName });
const options = [
  { id: "continue", kind: "own", label: "Continue · Part 2" },
  { id: "finish", kind: "own", label: "Finish" },
  { id: "a", kind: "input", label: "Combat: High", music: "Battle", needs: [need("Combat", "High")], status: "Unheard music", sync: "at the next bar", elsewhere: false },
  { id: "b", kind: "input", label: "Mood: Calm", music: "Hangar", needs: [need("Mood", "Calm"), need("Place", "Hangar")], status: "Heard before", elsewhere: false },
  { id: "c", kind: "input", label: "Mode: Arena", music: "Arena Commander", needs: [need("Mode", "Arena")], elsewhere: true },
];

test("the window lists what the music does itself, the changes that fit, and the rest of the game", () => {
  const s = optionSections(options);
  assert.deepEqual(s.own.map((o) => [o.id, o.key]), [["continue", 1], ["finish", 2]]);
  assert.deepEqual(s.here.map((o) => [o.id, o.key]), [["a", 3], ["b", 4]]);
  assert.deepEqual(s.elsewhere.map((o) => [o.id, o.key]), [["c", 5]]);
  assert.equal(s.total, 3);
  const many = optionSections([...options, ...Array.from({ length: 8 }, (_, i) => ({ id: "x" + i, kind: "input", label: "x" }))]);
  assert.equal(many.here.at(-1).key, 0, "only the first nine have a number key");
});

test("the filter matches music, inputs and status, every word, and leaves Continue and Finish", () => {
  assert.deepEqual(optionSections(options, "hangar").here.map((o) => o.id), ["b"]);
  assert.deepEqual(optionSections(options, "mood calm").here.map((o) => o.id), ["b"]);
  assert.deepEqual(optionSections(options, "UNHEARD").here.map((o) => o.id), ["a"]);
  const none = optionSections(options, "calm arena");
  assert.deepEqual([none.here.length, none.elsewhere.length, none.total, none.own.length], [0, 0, 3, 2]);
  assert.equal(optionSections(options, "arena").elsewhere[0].key, 5, "a number key stays with its option");
});

test("a row names the inputs its option sets", () => {
  assert.equal(needsLabel(options[3]), "Mood: Calm · Place: Hangar");
  assert.equal(needsLabel({}), "");
});

test("the window follows the piece playing unless it was opened from a row that still exists", () => {
  const entries = [{ id: "e0", state: "past" }, { id: "e1", state: "current" }, { id: "e2", state: "ahead" }];
  assert.equal(shownIndex(entries, null), 1);
  assert.equal(shownIndex(entries, "e0"), 0);
  assert.equal(shownIndex(entries, "gone"), 1, "a row a branch removed gives way to playback");
  assert.equal(shownIndex([{ id: "e0", state: "past" }], null), 0);
  assert.equal(shownIndex([], null), -1);
});

test("the list rebuilds only when what it shows changes", () => {
  const e = { id: "e1", options, selected: "continue" };
  assert.equal(windowKey(e, ""), windowKey({ ...e, selected: "a", options: options.map((o) => ({ ...o })) }, ""));
  assert.notEqual(windowKey(e, ""), windowKey(e, "calm"));
  assert.notEqual(windowKey(e, ""), windowKey({ ...e, id: "e2" }, ""));
  assert.notEqual(windowKey(e, ""), windowKey({ ...e, options: options.slice(0, 4) }, ""));
});

test("the window is kept on screen", () => {
  assert.deepEqual(clampTo(2000, -50, 440, 300, 1280, 720), { x: 832, y: 8 });
  assert.deepEqual(clampTo(100, 200, 440, 300, 1280, 720), { x: 100, y: 200 });
});

test("only the piece the keys act on lists its options with number keys", () => {
  const s = optionSections(options, "", false);
  assert.deepEqual([...s.own, ...s.here, ...s.elsewhere].map((o) => o.key), [0, 0, 0, 0, 0]);
  const e = { id: "e1", options, state: "current" };
  assert.notEqual(windowKey(e, ""), windowKey({ ...e, state: "past" }, ""), "the piece stops playing: the badges go");
});
