import test from "node:test";
import assert from "node:assert/strict";
import { createBrowse } from "../../../src/state/browse.ts";

const cue = (id, name, locations = []) => ({ id, name, locations: new Set(locations), choices: ["a"] });
const cues = [cue("nyx", "MUS_Nyx_Calm", ["Nyx"]), cue("pyro", "Pyro_Combat", ["Pyro"]), cue("global", "Global_Music"), cue("other", "Odd", ["Other music"])];

test("the list shown follows the search, the location group and added-only", () => {
  const browse = createBrowse();
  browse.cues.value = cues;
  const ids = () => browse.visibleCues.value.map((q) => q.id);
  assert.deepEqual(ids(), ["global", "nyx", "pyro"], "by name, Other music set apart");
  browse.query.value = "combat";
  assert.deepEqual(ids(), ["pyro"]);
  browse.query.value = "";
  browse.region.value = "Nyx";
  assert.deepEqual(ids(), ["nyx"]);
  browse.region.value = "";
  browse.changes.value = new Map([["global", { recordings: [] }]]);
  browse.addedOnly.value = true;
  assert.deepEqual(ids(), ["global"]);
});

test("Up and Down step through the list as shown, from either end where nothing shown is selected, without wrapping", () => {
  const browse = createBrowse();
  browse.cues.value = cues;
  const [global, nyx, pyro] = browse.visibleCues.value;
  assert.equal(browse.step(null, -1), pyro);
  assert.equal(browse.step(null, 1), global);
  assert.equal(browse.step(nyx, 1), pyro);
  assert.equal(browse.step(pyro, 1), null, "no wrap");
  assert.equal(browse.step(global, -1), null);
  assert.equal(browse.step(cues[3], 1), global, "a selected cue not shown");
});

test("revealing a cue shows its location group with no search or filter", () => {
  const browse = createBrowse();
  browse.cues.value = cues;
  browse.query.value = "nyx";
  browse.addedOnly.value = true;
  browse.reveal(cues[3]);
  assert.deepEqual([browse.region.value, browse.query.value, browse.addedOnly.value], ["Other music", "", false]);
  assert.deepEqual(browse.visibleCues.value.map((q) => q.id), ["other"]);
});

test("a comparison marks the list and names the index; ending it ends added-only too", () => {
  const browse = createBrowse();
  browse.cues.value = cues;
  const changes = new Map([["nyx", { newCue: true, recordings: [] }]]);
  browse.compare(changes, "LIVE / 4.0");
  browse.addedOnly.value = true;
  assert.deepEqual([browse.changes.value, browse.comparison.value], [changes, "LIVE / 4.0"]);
  assert.deepEqual(browse.visibleCues.value.map((q) => q.id), ["nyx"]);
  browse.compare(null);
  assert.deepEqual([browse.changes.value.size, browse.comparison.value, browse.addedOnly.value], [0, "", false]);
});

test("showing the selected row is asked of the list, focused or not", () => {
  const browse = createBrowse();
  assert.equal(browse.showRequest.value, null);
  browse.showSelected({ focus: true });
  assert.deepEqual(browse.showRequest.value, { focus: true });
  browse.showSelected();
  assert.deepEqual(browse.showRequest.value, { focus: false });
});
