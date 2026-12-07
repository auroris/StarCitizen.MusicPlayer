import test from "node:test";
import assert from "node:assert/strict";
import {
  filterLibrary,
  savedCounts,
  renderLibrary,
  selectLibraryCue,
} from "../public/library-view.js";
import { withFakeDom } from "./helpers/fake-dom.js";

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
  assert.deepEqual(ids({}), ["nyx", "pyro", "global"]);
  assert.deepEqual(ids({ query: "  CALM " }), ["nyx"], "trimmed and case-blind");
  assert.deepEqual(ids({ query: "stanton" }), ["pyro"], "locations are searched too");
  assert.deepEqual(ids({ region: "Nyx" }), ["nyx"]);
  assert.deepEqual(ids({ region: "Nyx", query: "pyro" }), []);
  assert.deepEqual(ids({ addedOnly: true, changes }), ["pyro"]);
  assert.deepEqual(ids({ addedOnly: false, changes }), ["nyx", "pyro", "global"]);
});

test("savedCounts counts saved mixes per cue", () => {
  const counts = savedCounts([{ cue: "nyx" }, { cue: "nyx" }, { cue: "pyro" }]);
  assert.equal(counts.get("nyx"), 2);
  assert.equal(counts.get("pyro"), 1);
  assert.equal(counts.get("global"), undefined);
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
    renderLibrary(cues, cues[1], (q) => chosen.push(q.id), [{ cue: "pyro" }, { cue: "pyro" }], changes);
    assert.equal(dom.count.textContent, "3");
    const rows = dom.results.querySelectorAll("label.result");
    assert.deepEqual(rows.map((r) => r.querySelector(".result-name").textContent), ["Nyx Calm", "Pyro Combat", "Global Music"]);
    assert.equal(rows[0].title, "MUS_Nyx_Calm");
    assert.deepEqual(rows[0].querySelectorAll(".badge").map((b) => b.textContent), ["New cue", "+2 rec"]);
    assert.equal(rows[0].querySelectorAll(".badge")[1].title, "New recordings: r1, r2");
    const pyroBadges = rows[1].querySelectorAll(".badge");
    assert.deepEqual(pyroBadges.map((b) => [b.textContent, b.title]), [
      ["★2", "2 saved mix(es)"],
      ["3v", "3 versions in this cue"],
    ]);
    assert.equal(rows[2].querySelector(".result-badges"), null, "no empty badge strip");
    assert.equal(dom.results.querySelector("input:checked").value, "pyro");
    assert.equal(dom.results.scrollTop, 40, "the list keeps its scroll position");
    rows[0].querySelector("input").onclick();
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
    renderLibrary(cues, null, () => {}, [], new Map([["global", { recordings: [] }]]), true);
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
