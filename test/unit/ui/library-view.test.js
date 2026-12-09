import test from "node:test";
import assert from "node:assert/strict";
import {
  filterLibrary,
  regionFor,
  regionOptions,
  EXTRAS_VALUE,
  renderLibrary,
  selectLibraryCue,
  stepTrack,
} from "../../../src/ui/library/view.ts";
import { withFakeDom } from "../../helpers/fake-dom.js";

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

function libraryDom(search = "", region = "") {
  const make = (tag, id, value) => {
    const node = document.createElement(tag);
    node.id = id;
    if (value != null) node.value = value;
    document.body.append(node);
    return node;
  };
  const regionSelect = make("select", "region");
  for (const v of ["", "Nyx", "Pyro"]) regionSelect.add(new Option(v || "All", v));
  regionSelect.value = region;
  return {
    search: make("input", "search", search),
    region: regionSelect,
    count: make("span", "count"),
    results: make("div", "results"),
  };
}

test("renderLibrary lists the matching cues with their badges", () =>
  withFakeDom(() => {
    const dom = libraryDom();
    dom.results.scrollTop = 40;
    const changes = new Map([["nyx", { newCue: true, recordings: ["r1", "r2"] }]]);
    const chosen = [];
    renderLibrary(cues, cues[1], (q) => chosen.push(q.id), changes);
    assert.equal(dom.count.textContent, "3");
    const rows = dom.results.querySelectorAll("label.result");
    assert.deepEqual(rows.map((r) => r.querySelector(".result-name").textContent), ["Global Music", "Nyx Calm", "Pyro Combat"]);
    assert.equal(rows[1].title, "MUS_Nyx_Calm");
    assert.deepEqual(rows[1].querySelectorAll(".badge").map((b) => b.textContent), ["New cue", "+2 rec"]);
    assert.equal(rows[1].querySelectorAll(".badge")[1].title, "New recordings: r1, r2");
    const pyroBadges = rows[2].querySelectorAll(".badge");
    assert.deepEqual(pyroBadges.map((b) => [b.textContent, b.title]), [
      ["3v", "3 versions in this cue"],
    ]);
    assert.equal(rows[0].querySelector(".result-badges"), null, "no empty badge strip");
    assert.equal(dom.results.querySelector("input:checked").value, "pyro");
    assert.equal(dom.results.scrollTop, 40, "the list keeps its scroll position");
    rows[1].querySelector("input").onclick();
    return Promise.resolve().then(() => assert.deepEqual(chosen, ["nyx"]));
  }));

test("renderLibrary reads the search box and region, and says when nothing matches", () =>
  withFakeDom(() => {
    const dom = libraryDom("combat", "Pyro");
    renderLibrary(cues, null, () => {});
    assert.equal(dom.count.textContent, "1");
    assert.equal(dom.results.querySelectorAll(".result").length, 1);
    dom.search.value = "nothing";
    renderLibrary(cues, null, () => {});
    assert.equal(dom.count.textContent, "0");
    assert.equal(dom.results.querySelector(".empty-msg").textContent, "No matching tracks.");
    dom.search.value = "";
    dom.region.value = "";
    renderLibrary(cues, null, () => {}, new Map([["global", { recordings: [] }]]), true);
    assert.deepEqual(dom.results.querySelectorAll("input").map((i) => i.value), ["global"]);
  }));

test("selectLibraryCue checks the cue's row, or clears the old one", () =>
  withFakeDom(() => {
    const dom = libraryDom();
    renderLibrary(cues, cues[0], () => {});
    const checked = () => dom.results.querySelectorAll("input:checked").map((i) => i.value);
    assert.deepEqual(checked(), ["nyx"]);
    selectLibraryCue(cues[2]);
    assert.deepEqual(checked(), ["global"]);
    selectLibraryCue(cue("gone", "Filtered out"));
    assert.deepEqual(checked(), []);
  }));

test("renderLibrary reuses rows while typing and leaves an unchanged list alone", () =>
  withFakeDom(() => {
    const dom = libraryDom();
    const choose = () => {};
    const changes = new Map();
    renderLibrary(cues, cues[0], choose, changes);
    const [, nyx, pyro] = dom.results.querySelectorAll("label.result");
    dom.search.value = "pyro";
    renderLibrary(cues, cues[0], choose, changes);
    assert.deepEqual(dom.results.querySelectorAll("label.result"), [pyro], "narrowed, with the same row");
    assert.equal(dom.count.textContent, "1");
    dom.search.value = "";
    renderLibrary(cues, cues[0], choose, changes);
    const rows = dom.results.querySelectorAll("label.result");
    assert.equal(rows[1], nyx);
    assert.equal(dom.results.querySelector("input:checked").value, "nyx");
    // The same query and results: nothing is rebuilt, but the check follows the selection.
    rows[2].querySelector("input").checked = true;
    rows[1].querySelector("input").checked = false;
    dom.count.textContent = "untouched";
    renderLibrary(cues, cues[0], choose, changes);
    assert.equal(dom.count.textContent, "untouched");
    assert.deepEqual(dom.results.querySelectorAll("input:checked").map((i) => i.value), ["nyx"]);
    // Another selection, comparison or choice count renders again.
    renderLibrary(cues, cues[1], choose, changes);
    assert.equal(dom.count.textContent, "3");
    assert.deepEqual(dom.results.querySelectorAll("input:checked").map((i) => i.value), ["pyro"]);
    renderLibrary(cues, cues[1], choose, new Map([["nyx", { newCue: true, recordings: [] }]]));
    const rebuilt = dom.results.querySelectorAll("label.result");
    assert.notEqual(rebuilt[1], nyx, "a new comparison rebuilds the row it marks");
    assert.equal(rebuilt[2], pyro);
    assert.deepEqual(rebuilt[1].querySelectorAll(".badge").map((b) => b.textContent), ["New cue"]);
    const global = cue("g", "Grown", [], []);
    renderLibrary([global], null, choose);
    global.choices = ["a", "b"];
    renderLibrary([global], null, choose);
    assert.equal(dom.results.querySelector(".badge").textContent, "2v", "a cue given versions shows them");
  }));

test("stepTrack selects the track above or below as a click does, without wrapping, and moves a row's focus", () =>
  withFakeDom(async () => {
    const dom = libraryDom();
    const chosen = [];
    renderLibrary(cues, null, (q) => chosen.push(q.id));
    const radios = dom.results.querySelectorAll("input");
    stepTrack(-1);
    await Promise.resolve();
    assert.deepEqual(chosen, ["pyro"], "Up with none selected takes the last");
    stepTrack(1);
    assert.deepEqual(chosen, ["pyro"], "the list does not wrap");
    radios[2].focus();
    stepTrack(-1);
    await Promise.resolve();
    assert.deepEqual(chosen, ["pyro", "nyx"]);
    assert.equal(radios[1].checked, true);
    assert.equal(document.activeElement, radios[1], "a focused row hands the focus on");
    document.body.focus();
    stepTrack(-1);
    await Promise.resolve();
    assert.deepEqual(chosen, ["pyro", "nyx", "global"]);
    assert.equal(document.activeElement, document.body, "focus elsewhere stays put");
  }));
