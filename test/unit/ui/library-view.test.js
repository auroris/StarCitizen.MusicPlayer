import test from "node:test";
import assert from "node:assert/strict";
import { renderLibrary, selectLibraryCue, showSelectedTrack } from "../../../src/ui/library/view.ts";
import { filterLibrary } from "../../../src/catalog/library-filter.ts";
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
    renderLibrary(filterLibrary(cues), cues[1], (q) => chosen.push(q.id), changes);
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

test("renderLibrary shows the cues it is given, and says when there are none", () =>
  withFakeDom(() => {
    const dom = libraryDom();
    renderLibrary(filterLibrary(cues, { query: "combat" }), null, () => {});
    assert.equal(dom.count.textContent, "1");
    assert.equal(dom.results.querySelectorAll(".result").length, 1);
    renderLibrary([], null, () => {});
    assert.equal(dom.count.textContent, "0");
    assert.equal(dom.results.querySelector(".empty-msg").textContent, "No matching tracks.");
  }));

test("selectLibraryCue checks the cue's row, or clears the old one", () =>
  withFakeDom(() => {
    const dom = libraryDom();
    renderLibrary(filterLibrary(cues), cues[0], () => {});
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
    renderLibrary(filterLibrary(cues), cues[0], choose, changes);
    const [, nyx, pyro] = dom.results.querySelectorAll("label.result");
    renderLibrary(filterLibrary(cues, { query: "pyro" }), cues[0], choose, changes);
    assert.deepEqual(dom.results.querySelectorAll("label.result"), [pyro], "narrowed, with the same row");
    assert.equal(dom.count.textContent, "1");
    renderLibrary(filterLibrary(cues), cues[0], choose, changes);
    const rows = dom.results.querySelectorAll("label.result");
    assert.equal(rows[1], nyx);
    assert.equal(dom.results.querySelector("input:checked").value, "nyx");
    // The same query and results: nothing is rebuilt, but the check follows the selection.
    rows[2].querySelector("input").checked = true;
    rows[1].querySelector("input").checked = false;
    dom.count.textContent = "untouched";
    renderLibrary(filterLibrary(cues), cues[0], choose, changes);
    assert.equal(dom.count.textContent, "untouched");
    assert.deepEqual(dom.results.querySelectorAll("input:checked").map((i) => i.value), ["nyx"]);
    // Another selection, comparison or choice count renders again.
    renderLibrary(filterLibrary(cues), cues[1], choose, changes);
    assert.equal(dom.count.textContent, "3");
    assert.deepEqual(dom.results.querySelectorAll("input:checked").map((i) => i.value), ["pyro"]);
    renderLibrary(filterLibrary(cues), cues[1], choose, new Map([["nyx", { newCue: true, recordings: [] }]]));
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

test("showSelectedTrack hands the focus to the checked row only when asked", () =>
  withFakeDom(() => {
    const dom = libraryDom();
    renderLibrary(filterLibrary(cues), cues[0], () => {});
    const radios = dom.results.querySelectorAll("input");
    document.body.focus();
    showSelectedTrack();
    assert.equal(document.activeElement, document.body, "focus elsewhere stays put");
    showSelectedTrack({ focus: true });
    assert.equal(document.activeElement, radios[1]);
  }));
