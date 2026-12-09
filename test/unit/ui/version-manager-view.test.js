import test from "node:test";
import assert from "node:assert/strict";
import { compareSummaryModel, renderVersionManager } from "../../../src/ui/versions/version-manager-view.ts";
import { withFakeDom } from "../../helpers/fake-dom.js";

test("compareSummaryModel words the comparison strip", () => {
  const a = { channel: "LIVE", build: "4.1.0" };
  const b = { channel: "PTU", build: "4.2.0" };
  assert.deepEqual(compareSummaryModel(b, a, 2), {
    parts: [
      ["Highlight additions in", ""],
      ["PTU 4.2.0", "vm-compare-target"],
      ["since", ""],
      ["LIVE 4.1.0", "vm-compare-base"],
    ],
    clearHidden: false,
  });
  assert.match(compareSummaryModel(b, null, 2).parts[0][0], /^No baseline selected/);
  assert.equal(compareSummaryModel(b, null, 2).clearHidden, true);
  assert.match(compareSummaryModel(b, null, 1).parts[0][0], /^Add or import a second version/);
  assert.match(compareSummaryModel(null, null, 3).parts[0][0], /^Add or import a second version/);
});

function els() {
  const node = (tag = "div") => document.createElement(tag);
  return {
    count: node("span"),
    populated: node(),
    empty: node(),
    list: node(),
    compareSummary: node(),
    clearCompare: node("button"),
    openBtn: node("button"),
    status: node("span"),
  };
}

const state = {
  versions: [
    { id: "a", label: "LIVE / 4.1.0", cues: 10 },
    { id: "b", label: "PTU / 4.2.0" },
  ],
  installs: [],
  activeId: "a",
  activeFolder: "C:/Games/LIVE",
  audioAvailable: true,
  selectedId: "b",
  compareId: "a",
  appliedCompareId: "",
  hasLibrary: true,
  statusMessage: "Saved",
  statusTone: "ok",
};

test("renderVersionManager: a row click selects, but a click on its buttons does not", () =>
  withFakeDom(async () => {
    const calls = [];
    const e = els();
    renderVersionManager(e, state, {
      onSelect: (id) => calls.push(["select", id]),
      onActivate: (id) => calls.push(["activate", id]),
      onToggleCompare: (id) => calls.push(["compare", id]),
      onExport: (id) => calls.push(["export", id]),
      onRemove: (id) => calls.push(["remove", id]),
    });
    assert.equal(e.count.textContent, "2 saved");
    const rows = e.list.querySelectorAll(".vm-row");
    assert.deepEqual(rows.map((r) => r.dataset.versionId), ["b", "a"]);
    const [ptu, live] = rows;
    assert.equal(ptu.className, "vm-row is-selected");
    assert.equal(live.className, "vm-row is-baseline");

    const compare = live.querySelector(".vm-compare-btn");
    assert.equal(compare.textContent, "Comparing ✓");
    live.dispatch("click", { target: compare });
    live.dispatch("dblclick", { target: compare });
    assert.deepEqual(calls, [], "the row ignores clicks on its buttons");
    await compare.click();
    live.dispatch("click", { target: live.querySelector(".vm-build") });
    live.dispatch("dblclick", { target: live.querySelector(".vm-row-info") });
    assert.deepEqual(calls, [["compare", "a"], ["select", "a"], ["activate", "a"]]);

    assert.equal(live.querySelector(".vm-remove-btn").disabled, true, "the open version cannot be removed");
    assert.deepEqual(
      e.compareSummary.children.map((c) => c.textContent),
      ["Highlight additions in", "PTU 4.2.0", "since", "LIVE 4.1.0"],
    );
    assert.equal(e.clearCompare.hidden, false);
    assert.equal(e.openBtn.textContent, "Open PTU 4.2");
    assert.equal(e.status.className, "is-ok");
  }));

test("renderVersionManager: arrow keys move the selection and focus", () =>
  withFakeDom(() => {
    const selected = [];
    const e = els();
    document.body.append(e.list);
    renderVersionManager(e, state, { onSelect: (id) => selected.push(id) });
    const infos = e.list.querySelectorAll('[role="radio"]');
    assert.deepEqual(infos.map((i) => i.tabIndex), [0, -1]);
    infos[0].dispatch("keydown", { key: "ArrowDown" });
    assert.deepEqual(selected, ["a"]);
    assert.equal(document.activeElement, infos[1]);
    infos[0].dispatch("keydown", { key: "ArrowUp" });
    assert.deepEqual(selected, ["a", "a"], "wraps around");
    infos[0].dispatch("keydown", { key: "Enter" });
    assert.deepEqual(selected, ["a", "a", "b"]);
  }));

test("renderVersionManager: an armed remove button asks for confirmation", () =>
  withFakeDom(() => {
    const e = els();
    renderVersionManager(e, { ...state, removeArmed: "b" }, { onRemove() {} });
    const [ptu, live] = e.list.querySelectorAll(".vm-remove-btn");
    assert.equal(ptu.textContent, "Remove?");
    assert.equal(ptu.className, "ghost-btn vm-remove-btn armed");
    assert.equal(ptu.getAttribute("aria-label"), "Confirm: Remove PTU / 4.2.0");
    assert.equal(live.textContent, "✕");
    // The open version is never armed.
    renderVersionManager(e, { ...state, removeArmed: "a" }, { onRemove() {} });
    assert.equal(e.list.querySelectorAll(".vm-remove-btn.armed").length, 0);
  }));
