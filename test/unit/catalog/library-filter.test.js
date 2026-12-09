import test from "node:test";
import assert from "node:assert/strict";
import { filterLibrary, regionFor, regionOptions, EXTRAS_VALUE, stepFrom } from "../../../src/catalog/library-filter.ts";

const cue = (id, name, locations = [], choices = ["a"]) => ({
  id,
  name,
  locations: new Set(locations),
  choices,
});
const cues = [
  cue("nyx", "MUS_Nyx_Calm", ["Nyx"]),
  cue("pyro", "Pyro_Combat", ["Pyro", "Stanton"], ["a", "b", "c"]),
  cue("global", "Global_Music"),
];

test("filterLibrary narrows by added cues, region and name or location text", () => {
  const changes = new Map([["pyro", { newCue: true, recordings: [] }]]);
  const ids = (opts) => filterLibrary(cues, opts).map((q) => q.id);
  assert.deepEqual(ids({}), ["global", "nyx", "pyro"]);
  assert.deepEqual(ids({ query: "  CALM " }), ["nyx"], "trimmed and case-blind");
  assert.deepEqual(ids({ query: "stanton" }), ["pyro"], "locations are searched too");
  assert.deepEqual(ids({ region: "Nyx" }), ["nyx"]);
  assert.deepEqual(ids({ region: "Nyx", query: "pyro" }), []);
  assert.deepEqual(ids({ addedOnly: true, changes }), ["pyro"]);
  assert.deepEqual(ids({ addedOnly: false, changes }), ["global", "nyx", "pyro"]);
});

test("filterLibrary lists cues by name, numbers in order, and leaves the catalog's order alone", () => {
  const list = [cue("b10", "Combat_10"), cue("a", "ambient"), cue("b2", "MUS_combat_2"), cue("e", "Émeute")];
  const names = filterLibrary(list).map((q) => q.name);
  assert.deepEqual(names, ["ambient", "MUS_combat_2", "Combat_10", "Émeute"], "by the name shown, prefix dropped");
  assert.deepEqual(list.map((q) => q.id), ["b10", "a", "b2", "e"]);
});

test("filterLibrary leaves Other music out of all locations, and shows it when picked", () => {
  const part = cue("part:1", "Calm · 1", ["Other music"]);
  const list = [...cues, part];
  const ids = (opts) => filterLibrary(list, opts).map((q) => q.id);
  assert.deepEqual(ids({}), ["global", "nyx", "pyro"]);
  assert.deepEqual(ids({ query: "calm" }), ["nyx"]);
  assert.deepEqual(ids({ region: "Other music" }), ["part:1"]);
  assert.equal(regionFor(part), "Other music");
  assert.equal(regionFor(cues[0]), "");
  assert.equal(regionFor(null), "");
});

test("filterLibrary leaves Ambience out of all locations too, and shows it when picked", () => {
  const room = cue("part:2", "Room Tone 1", ["Ambience"]);
  const ids = (opts) => filterLibrary([...cues, room], opts).map((q) => q.id);
  assert.deepEqual(ids({}), ["global", "nyx", "pyro"]);
  assert.deepEqual(ids({ region: "Ambience" }), ["part:2"]);
  assert.equal(regionFor(room), "Ambience");
});

test("Extras shows every group set apart, as All locations shows every place", () => {
  const list = [...cues, cue("part:1", "Calm · 1", ["Other music"]), cue("part:2", "Room Tone 1", ["Ambience"])];
  const ids = (opts) => filterLibrary(list, opts).map((q) => q.id);
  assert.deepEqual(ids({ region: EXTRAS_VALUE }), ["part:1", "part:2"]);
  assert.deepEqual(ids({ region: EXTRAS_VALUE, query: "room" }), ["part:2"]);
});

test("the location list puts the places under All locations, and the groups set apart under Extras below a rule", () => {
  const list = [...cues, cue("part:1", "Calm · 1", ["Other music"]), cue("part:2", "Room Tone 1", ["Ambience"])];
  assert.deepEqual(regionOptions(list).map((o) => [o.label, o.value, o.disabled]), [
    ["All locations", "", false],
    ["\u2003Nyx", "Nyx", false],
    ["\u2003Pyro", "Pyro", false],
    ["\u2003Stanton", "Stanton", false],
    ["\u2500".repeat(12), "-", true],
    ["Extras", EXTRAS_VALUE, false],
    ["\u2003Ambience", "Ambience", false],
    ["\u2003Other music", "Other music", false],
  ]);
  assert.equal(regionOptions(cues).some((o) => o.value === EXTRAS_VALUE), false, "no Extras without its groups");
});

test("stepFrom gives the cue above or below in the list shown, without wrapping", () => {
  const [global, nyx, pyro] = filterLibrary(cues);
  const shown = [global, nyx, pyro];
  assert.equal(stepFrom(shown, null, -1), pyro, "Up with none selected takes the last");
  assert.equal(stepFrom(shown, null, 1), global, "Down with none selected takes the first");
  assert.equal(stepFrom(shown, pyro, 1), null, "the list does not wrap");
  assert.equal(stepFrom(shown, pyro, -1), nyx);
  assert.equal(stepFrom([], null, 1), null);
});
