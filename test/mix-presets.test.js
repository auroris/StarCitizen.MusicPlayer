import test from "node:test";
import assert from "node:assert/strict";
import { createMixPresets } from "../public/mix-presets.js";

// Promise with its settle functions, for holding a store call open.
function deferred() {
  let resolve;
  const promise = new Promise((res) => (resolve = res));
  return { promise, resolve };
}

function fakeStore() {
  const rows = new Map();
  const store = {
    calls: [],
    hold: null,
    async savedMixes() {
      store.calls.push(["list"]);
      return [...rows.values()].map((r) => structuredClone(r));
    },
    async storeMix(record) {
      store.calls.push(["store", record]);
      if (store.hold) await store.hold.promise;
      rows.set(record.id, structuredClone(record));
    },
    async deleteMix(id) {
      store.calls.push(["delete", id]);
      rows.delete(id);
    },
    rows,
  };
  return store;
}

const newDraft = (fields = {}) => ({
  levels: {},
  takes: {},
  mutes: [],
  master: 0,
  custom: false,
  ...fields,
});

const seg = (id, tracks = ["t1", "t2"]) => ({ id, tracks: tracks.map((t) => ({ id: t })) });

// A selection of two cues: A (segments a1, a2) and B (segment b1). choose and
// setSegment behave like the Library's: a new segment opens its own draft.
function setup({ playing = false, store = fakeStore() } = {}) {
  const segs = { a1: seg("a1"), a2: seg("a2"), b1: seg("b1", ["u1"]) };
  const cues = [
    { id: "A", name: "Cue A", choices: ["a1", "a2"] },
    { id: "B", name: "Cue B", choices: ["b1"] },
  ];
  const log = [];
  const drafts = new Map();
  const sel = { selected: cues[0], segment: segs.a1, choices: cues[0].choices, draft: newDraft() };
  drafts.set("A/a1", sel.draft);
  const openDraft = () => {
    const key = sel.selected.id + "/" + sel.segment?.id;
    if (!drafts.has(key)) drafts.set(key, newDraft());
    sel.draft = drafts.get(key);
  };
  let dialog = null;
  const playback = {
    running: () => playing,
    elapsed: () => 4,
    stop() {
      log.push(["stop"]);
    },
    setPosition(at) {
      log.push(["position", at]);
    },
    play(at) {
      log.push(["play", at]);
      return Promise.resolve();
    },
  };
  const presets = createMixPresets({
    store,
    getCues: () => cues,
    isSwitchCue: id => id === "global",
    getSelection: () => sel,
    choose(q, variation, options) {
      log.push(["choose", q.id, variation, options]);
      sel.selected = q;
      sel.choices = q.choices;
      sel.segment = segs[variation] ?? null;
      presets.clearLoaded();
      openDraft();
    },
    setSegment(id, options) {
      log.push(["setSegment", id, options]);
      sel.segment = segs[id] ?? null;
      presets.clearLoaded();
      openDraft();
    },
    retake() {
      log.push(["retake"]);
    },
    playback,
    openSave(options) {
      dialog = options;
    },
    newId: () => "new-id",
    onBrowse: () => log.push(["browse"]),
    onChange: () => log.push(["render"]),
    onStatus: (text) => log.push(["status", text]),
  });
  return { presets, store, sel, segs, cues, log, drafts, dialog: () => dialog, setPlaying: (p) => (playing = p) };
}

const record = (fields = {}) => ({
  id: "r1",
  cue: "A",
  cueName: "Cue A",
  base: "a2",
  name: "Mine",
  tracks: ["t1", "t2"],
  mix: { levels: { t1: -6 }, takes: { t2: "x" }, mutes: ["t1"], master: -3 },
  ...fields,
});

test("starts empty and loads the records from the store", async () => {
  const { presets, store } = setup();
  assert.deepEqual([presets.records, presets.loadedId, presets.repair], [[], "", null]);
  store.rows.set("r1", record());
  await presets.loadRecords();
  assert.deepEqual(presets.records.map((r) => r.id), ["r1"]);
});

test("save as new: a non-custom draft saves an empty mix and becomes the loaded one", async () => {
  const { presets, store, sel, log, dialog } = setup();
  sel.draft.levels.t1 = -10;
  presets.saveMixAsNew();
  const d = dialog();
  assert.equal(d.title, "Save mix");
  assert.equal(d.initialName, "");
  assert.equal(d.initialId, "");
  assert.equal(d.isCurrent(), true);
  await d.save("First");
  const [, saved] = store.calls.find((c) => c[0] === "store");
  assert.deepEqual(saved, {
    tracks: ["t1", "t2"],
    id: "new-id",
    cue: "A",
    cueName: "Cue A",
    base: "a1",
    name: "First",
    mix: { levels: {}, takes: {}, mutes: [], master: 0 },
  });
  assert.equal(presets.loadedId, "new-id");
  assert.equal(presets.repair, null);
  assert.deepEqual(presets.records.map((r) => r.name), ["First"]);
  assert.deepEqual(log, [["browse"], ["render"], ["status", "Saved First"]]);
  assert.equal(d.lookup("First")?.id, "new-id");
  assert.equal(d.lookup("Other"), undefined);
});

test("save as new copies a custom draft, then update stores it under the same id", async () => {
  const { presets, store, sel, log, dialog } = setup();
  Object.assign(sel.draft, { custom: true, levels: { t1: -2 }, takes: { t2: "k" }, mutes: ["t2"], master: 1 });
  presets.saveMixAsNew();
  await dialog().save("Custom");
  const saved = store.rows.get("new-id");
  assert.deepEqual(saved.mix, { levels: { t1: -2 }, takes: { t2: "k" }, mutes: ["t2"], master: 1 });
  sel.draft.levels.t1 = -8;
  assert.equal(saved.mix.levels.t1, -2, "the record is a copy");
  log.length = 0;
  await presets.updateLoadedMix(presets.records[0]);
  assert.equal(store.rows.get("new-id").mix.levels.t1, -8);
  assert.equal(store.rows.size, 1);
  assert.equal(presets.loadedId, "new-id");
  assert.deepEqual(log, [["browse"], ["render"], ["status", "Updated Custom"]]);
});

test("save as new: isCurrent and lookup follow the cue the dialog was opened on", async () => {
  const { presets, store, sel, cues, segs, dialog } = setup();
  store.rows.set("r1", record({ name: "Taken" }));
  store.rows.set("r2", record({ id: "r2", cue: "B", name: "Elsewhere" }));
  await presets.loadRecords();
  presets.saveMixAsNew();
  const d = dialog();
  assert.equal(d.lookup("Taken")?.id, "r1");
  assert.equal(d.lookup("Elsewhere"), undefined);
  sel.segment = segs.a2;
  assert.equal(d.isCurrent(), false);
  sel.segment = segs.a1;
  sel.selected = cues[1];
  assert.equal(d.isCurrent(), false);
  // Saved anyway: the record is for the cue and segment it was opened on.
  await d.save("Late");
  assert.equal(store.rows.get("new-id").cue, "A");
  assert.equal(store.rows.get("new-id").base, "a1");
});

test("update that resolves after the selection changed stores but leaves state alone", async () => {
  const store = fakeStore();
  const { presets, sel, segs, log } = setup({ store });
  store.rows.set("r1", record({ base: "a1" }));
  await presets.loadRecords();
  presets.loadRecord(presets.records[0]);
  store.hold = deferred();
  log.length = 0;
  const pending = presets.updateLoadedMix(presets.records[0]);
  sel.segment = segs.a2;
  store.hold.resolve();
  await pending;
  assert.equal(store.calls.filter((c) => c[0] === "store").length, 1);
  assert.equal(presets.loadedId, "r1");
  assert.deepEqual(log, [], "no render or status for a stale update");
});

test("update of a mix that is no longer the loaded one does not reload it", async () => {
  const { presets, store } = setup();
  store.rows.set("r1", record({ base: "a1" }));
  await presets.loadRecords();
  await presets.updateLoadedMix(presets.records[0]);
  assert.equal(presets.loadedId, "");
  assert.equal(store.rows.get("r1").base, "a1");
  assert.equal(store.rows.get("r1").mix.master, 0, "the current (Original) draft was stored");
});

test("rename stores the new name and keeps the repair record in step", async () => {
  const { presets, store, log, dialog } = setup();
  const r = record({ base: "gone" });
  store.rows.set("r1", r);
  store.rows.set("r2", record({ id: "r2", name: "Other" }));
  store.rows.set("r3", record({ id: "r3", cue: "B", name: "OnB" }));
  await presets.loadRecords();
  presets.loadRecord(r);
  assert.equal(presets.repair, r);
  presets.renameLoadedMix(r);
  const d = dialog();
  assert.deepEqual([d.title, d.initialName, d.initialId], ["Rename mix", "Mine", "r1"]);
  assert.equal(d.isCurrent(), true);
  assert.equal(d.lookup("Other")?.id, "r2");
  assert.equal(d.lookup("Mine"), undefined, "its own name is free");
  assert.equal(d.lookup("OnB"), undefined, "names are per cue");
  log.length = 0;
  await d.save("Better");
  assert.equal(store.rows.get("r1").name, "Better");
  assert.deepEqual(presets.repair, { ...r, name: "Better" });
  assert.deepEqual(log, [["browse"], ["render"], ["status", "Renamed to Better"]]);
});

test("rename of a mix not under repair leaves repair alone", async () => {
  const { presets, store, dialog } = setup();
  store.rows.set("r1", record());
  store.rows.set("r2", record({ id: "r2", base: "gone" }));
  await presets.loadRecords();
  presets.loadRecord(presets.records[1]);
  const repair = presets.repair;
  presets.renameLoadedMix(presets.records[0]);
  assert.equal(dialog().isCurrent(), false);
  await dialog().save("New");
  assert.equal(presets.repair, repair);
});

test("delete removes the record and clears the loaded id and repair it matches", async () => {
  const { presets, store, log } = setup();
  store.rows.set("r1", record({ base: "gone" }));
  store.rows.set("r2", record({ id: "r2" }));
  await presets.loadRecords();
  presets.loadRecord(presets.records[0]);
  assert.equal(presets.loadedId, "r1");
  log.length = 0;
  await presets.deleteSavedMix(presets.records[1]);
  assert.equal(presets.loadedId, "r1");
  assert.notEqual(presets.repair, null);
  await presets.deleteSavedMix(store.rows.get("r1"));
  assert.equal(presets.loadedId, "");
  assert.equal(presets.repair, null);
  assert.deepEqual(presets.records, []);
  assert.deepEqual(log.slice(-3), [["browse"], ["render"], ["status", "Deleted Mine"]]);
});

test("loadRecord on the current cue opens the base segment with the record's mix", () => {
  const { presets, sel, log, drafts } = setup();
  const r = record({ mix: { levels: { t1: -6 }, takes: { t2: "x" }, master: "-3" } });
  presets.loadRecord(r);
  assert.equal(sel.segment.id, "a2");
  assert.equal(sel.draft, drafts.get("A/a2"));
  assert.deepEqual(sel.draft, {
    levels: { t1: -6 },
    takes: { t2: "x" },
    mutes: [],
    master: -3,
    custom: true,
    sourceTracks: ["t1", "t2"],
  });
  assert.notEqual(sel.draft.levels, r.mix.levels, "copied, not shared");
  assert.equal(presets.loadedId, "r1");
  assert.equal(presets.repair, null);
  assert.deepEqual(log, [
    ["stop"],
    ["setSegment", "a2", { renderNow: false }],
    ["retake"],
    ["position", 0],
    ["render"],
    ["status", "Loaded Mine"],
  ]);
});

test("loadRecord on the segment already open keeps the position and resumes playback", () => {
  const { presets, log } = setup({ playing: true });
  presets.loadRecord(record({ base: "a1" }));
  assert.deepEqual(log.filter((e) => e[0] === "position" || e[0] === "play"), [
    ["position", 4],
    ["play", 4],
  ]);
});

test("loadRecord of another cue chooses it without autoplay and starts at 0", () => {
  const { presets, sel, log } = setup({ playing: true });
  presets.loadRecord(record({ cue: "B", base: "b1", tracks: undefined }));
  assert.deepEqual(log[0], ["choose", "B", "b1", { autoPlay: false }]);
  assert.equal(sel.selected.id, "B");
  assert.deepEqual(sel.draft.sourceTracks, []);
  assert.deepEqual(log.filter((e) => e[0] === "position" || e[0] === "play"), [
    ["position", 0],
    ["play", 0],
  ]);
});

test("loadRecord opens repair mode when the cue or base segment is missing", () => {
  for (const r of [record({ base: "gone" }), record({ cue: "nope" })]) {
    const { presets, sel, log } = setup({ playing: true });
    const draft = sel.draft;
    presets.loadRecord(r);
    assert.equal(presets.repair, r);
    assert.equal(presets.loadedId, "r1");
    assert.equal(sel.draft, draft, "the draft is left alone");
    assert.deepEqual(log, [
      ["status", `Segment ${r.base} is unavailable. Choose a replacement and rebase "Mine".`],
      ["render"],
    ]);
  }
});

test("loadRecord opens repair mode when the chosen cue has no segment", () => {
  const { presets, sel, cues } = setup();
  cues[1].choices = ["missing"];
  presets.loadRecord(record({ cue: "B", base: "missing" }));
  assert.equal(sel.segment, null);
  assert.equal(presets.repair.base, "missing");
});

test("loading a good record ends repair mode", () => {
  const { presets } = setup();
  presets.loadRecord(record({ base: "gone" }));
  presets.loadRecord(record());
  assert.equal(presets.repair, null);
});

test("rebase moves the repaired record onto the open segment and loads it", async () => {
  const { presets, store, sel, segs, cues, log } = setup();
  const r = record({ base: "gone", cue: "B", cueName: "Cue B" });
  store.rows.set("r1", r);
  presets.loadRecord(r);
  assert.equal(sel.selected.id, "B");
  // The listener picks a replacement on another cue.
  sel.selected = cues[0];
  sel.choices = cues[0].choices;
  sel.segment = segs.a2;
  log.length = 0;
  await presets.rebase(r);
  assert.deepEqual(store.rows.get("r1"), { ...r, cue: "A", cueName: "Cue A", base: "a2" });
  assert.equal(presets.repair, null);
  assert.equal(presets.loadedId, "r1");
  assert.equal(sel.draft.custom, true);
  assert.deepEqual(log.slice(0, 2), [["browse"], ["stop"]]);
  assert.deepEqual(log.at(-1), ["status", "Loaded Mine"]);
});

test("a rebase that resolves after the selection or repair changed only stores", async () => {
  for (const change of ["segment", "repair"]) {
    const store = fakeStore();
    const { presets, sel, segs, log } = setup({ store });
    const r = record({ base: "gone" });
    presets.loadRecord(r);
    store.hold = deferred();
    log.length = 0;
    const pending = presets.rebase(r);
    if (change === "segment") sel.segment = segs.a2;
    else presets.clearRepair();
    store.hold.resolve();
    await pending;
    assert.equal(store.rows.get("r1").base, "a1");
    assert.deepEqual(log, []);
    assert.equal(presets.repair, change === "segment" ? r : null);
  }
});

test("clearLoaded and clearRepair reset the loaded mix and the repair", () => {
  const { presets } = setup();
  presets.loadRecord(record({ base: "gone" }));
  presets.clearLoaded();
  assert.equal(presets.loadedId, "");
  assert.notEqual(presets.repair, null);
  presets.clearRepair();
  assert.equal(presets.repair, null);
});


test("a saved Global mix opens its original segment under its new cue", async () => {
  const { presets, store, sel } = setup();
  store.rows.set("r1", record({ cue: "global", base: "b1" }));
  await presets.loadRecords();
  presets.loadRecord(presets.records[0]);
  assert.equal(sel.selected.id, "B");
  assert.equal(sel.segment.id, "b1");
  assert.equal(sel.draft.levels.t1, -6);
  assert.equal(store.rows.get("r1").cue, "global");
});
