import test from "node:test";
import assert from "node:assert/strict";
import { compareSummaryModel, managerModel, primaryActionState } from "./model.ts";

test("primaryActionState adapts label and mode to switching, comparing, or no-op", () => {
  const ptu = { id: "ptu", channel: "PTU", build: "5.0.203.55743" } as never;
  const live = { id: "live", channel: "LIVE", build: "4.10.201.48085" } as never;

  assert.deepEqual(primaryActionState({ selected: null }), {
    label: "Open Library",
    disabled: true,
    mode: "none",
  });

  assert.deepEqual(
    primaryActionState({
      selected: live,
      activeId: "ptu",
      hasLibrary: true,
    }),
    { label: "Open LIVE 4.10", disabled: false, mode: "open" },
  );

  assert.deepEqual(
    primaryActionState({
      selected: ptu,
      activeId: "ptu",
      compareId: "live",
      appliedCompareId: "",
      hasLibrary: true,
    }),
    { label: "Apply comparison", disabled: false, mode: "compare" },
  );

  assert.deepEqual(
    primaryActionState({
      selected: ptu,
      activeId: "ptu",
      compareId: "",
      appliedCompareId: "live",
      hasLibrary: true,
    }),
    { label: "Clear comparison", disabled: false, mode: "compare" },
  );

  assert.deepEqual(
    primaryActionState({
      selected: ptu,
      activeId: "ptu",
      compareId: "live",
      appliedCompareId: "live",
      hasLibrary: true,
    }),
    { label: "Done", disabled: false, mode: "done" },
  );
});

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

test("the dialog lists the newest label first, with its baseline marked and the button to match", () => {
  const view = managerModel({
    versions: [{ id: "a", label: "LIVE / 4.1.0", cues: 10 }, { id: "b", label: "PTU / 4.2.0" }] as never,
    installs: [], activeId: "a", activeFolder: "C:/Games/LIVE", audioAvailable: true,
    selectedId: "b", compareId: "a", appliedCompareId: "", hasLibrary: true,
  });
  assert.equal(view.count, "2 saved");
  assert.deepEqual(view.entries.map((e) => e.id), ["b", "a"]);
  assert.deepEqual([view.selected?.id, view.baseline?.id], ["b", "a"]);
  assert.equal(view.primary.label, "Open PTU 4.2");
  assert.deepEqual(view.summary.parts.map(([text]) => text), ["Highlight additions in", "PTU 4.2.0", "since", "LIVE 4.1.0"]);
  const published = managerModel({ ...view, versions: [{ id: "c", label: "LIVE / 4.3", url: "x" }] as never, installs: [], activeId: "", activeFolder: "", audioAvailable: false, selectedId: "", compareId: "", appliedCompareId: "", hasLibrary: false });
  assert.deepEqual([published.count, published.entries[0].published], ["1 available", true]);
  assert.equal(managerModel({ ...view, versions: [], installs: [], activeId: "", activeFolder: "", audioAvailable: false, selectedId: "", compareId: "", appliedCompareId: "", hasLibrary: false }).count, "Empty");
});
