import test from "node:test";
import assert from "node:assert/strict";
import {
  activeKey,
  comparisonKey,
  storedActive,
  versionManagerState,
} from "../../../src/state/version-manager.ts";
import { identityKey } from "../../../src/catalog/index-snapshot.ts";
import { versionDialog } from "../../../src/state/version-dialog.ts";
import { prefs } from "../../../src/state/prefs.ts";

function memoryStorage(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

const brokenStorage = {
  getItem() { throw Error("denied"); },
  setItem() { throw Error("denied"); },
  removeItem() { throw Error("denied"); },
};

const v = (id, label) => ({ id, label });
const LIVE41 = v("live41", "LIVE / 4.1");
const LIVE42 = v("live42", "LIVE / 4.2");
const PTU50 = v("ptu50", "PTU / 5.0");

function fakeDb({ versions = [], installs = [], snapshots = {} } = {}) {
  const db = {
    versionRows: [...versions],
    installRows: [...installs],
    snapshots,
    removed: [],
    saved: [],
    async versions() { return [...db.versionRows]; },
    async installs() { return [...db.installRows]; },
    async get(id) { return db.snapshots[id]; },
    async remove(id) {
      db.removed.push(id);
      db.versionRows = db.versionRows.filter((row) => row.id !== id);
      db.installRows = db.installRows
        .filter((row) => row.id !== id)
        .map((row) => (row.previous === id ? { ...row, previous: undefined } : row));
    },
    async save(data) {
      const info = { id: identityKey(data.archive), label: data.channel + " / imported" };
      db.saved.push(data);
      db.versionRows.push(info);
      return info;
    },
  };
  return db;
}

function setup({ versions = [LIVE41, LIVE42, PTU50], installs = [], active = {}, storage = memoryStorage(), snapshots } = {}) {
  const db = fakeDb({ versions, installs, snapshots });
  const vm = versionManagerState({ db, prefs: prefs(storage), active, versions: [...versions], installs: [...installs] });
  return { db, vm, state: vm.state, storage };
}

test("storedActive accepts only a stored object", () => {
  assert.deepEqual(storedActive(prefs(memoryStorage({ [activeKey]: '{"id":"a","folder":"F"}' }))), { id: "a", folder: "F" });
  for (const raw of ["[1]", "null", "3", "nope", ""])
    assert.deepEqual(storedActive(prefs(memoryStorage({ [activeKey]: raw }))), {});
  assert.deepEqual(storedActive(prefs(memoryStorage())), {});
  assert.deepEqual(storedActive(prefs(brokenStorage)), {});
});

test("open selects the active version, else the newest, with its baseline", () => {
  const { vm, state } = setup({ active: { id: "live41" }, installs: [{ id: "live41", folder: "F", previous: "ptu50" }] });
  vm.setStatus("old", "error");
  vm.open();
  assert.equal(state.selectedId, "live41");
  assert.equal(state.compareId, "ptu50");
  assert.equal(state.statusMessage, "");
  assert.equal(state.statusTone, "");

  const other = setup({ active: { id: "gone" } });
  other.vm.open();
  assert.equal(other.state.selectedId, "ptu50");
  assert.equal(other.state.compareId, "");

  const empty = setup({ versions: [] });
  empty.vm.open();
  assert.equal(empty.state.selectedId, "");
});

test("open with no saved active version selects the newest build, not the last channel name", () => {
  const versions = [v("live", "LIVE / 4.3.1"), v("ptu", "PTU / 4.2.0"), v("tech", "TECH-PREVIEW / 4.0.1")];
  const { vm, state } = setup({ versions });
  vm.open();
  assert.equal(state.selectedId, "live");
});

test("select resolves the stored baseline and reports whether anything changed", () => {
  const storage = memoryStorage({ [comparisonKey("live42")]: "live41", [comparisonKey("ptu50")]: "missing" });
  const { vm, state } = setup({ storage });
  assert.equal(vm.select("live42"), true);
  assert.equal(state.compareId, "live41");
  vm.setStatus("note");
  assert.equal(vm.select("live42"), false);
  assert.equal(state.statusMessage, "note");
  // A stored baseline that is no longer saved resolves to none.
  assert.equal(vm.select("ptu50"), true);
  assert.equal(state.compareId, "");
  // A stored empty choice beats the install's previous build.
  storage.setItem(comparisonKey("live41"), "");
  state.installs = [{ id: "live41", folder: "F", previous: "live42" }];
  vm.select("live41");
  assert.equal(state.compareId, "");
});

test("a version is never its own baseline", () => {
  const { vm, state } = setup({ storage: memoryStorage({ [comparisonKey("live42")]: "live42" }) });
  vm.select("live42");
  assert.equal(state.compareId, "");
  assert.equal(vm.toggleCompare("live42"), false);
  assert.equal(state.compareId, "");
});

test("toggleCompare picks, switches and clears the compare target", () => {
  const { vm, state } = setup();
  vm.select("ptu50");
  assert.equal(vm.toggleCompare("live42"), true);
  assert.equal(state.compareId, "live42");
  vm.toggleCompare("live41");
  assert.equal(state.compareId, "live41");
  vm.toggleCompare("live41");
  assert.equal(state.compareId, "");
  vm.toggleCompare("live41");
  vm.setStatus("x", "info");
  vm.clearCompare();
  assert.equal(state.compareId, "");
  assert.equal(state.statusMessage, "");
});

test("activate selects without clearing the status", () => {
  const { vm, state } = setup({ storage: memoryStorage({ [comparisonKey("live42")]: "live41" }) });
  vm.setStatus("keep");
  vm.activate("live42");
  assert.equal(state.selectedId, "live42");
  assert.equal(state.compareId, "live41");
  state.compareId = "ptu50";
  vm.activate("live42");
  assert.equal(state.compareId, "ptu50");
  assert.equal(state.statusMessage, "keep");
});

test("commit persists the compare choice and says what happens next", () => {
  const storage = memoryStorage();
  const { vm, state } = setup({ storage, active: { id: "ptu50" } });
  assert.equal(vm.commit(true), "none");
  assert.equal(storage.map.size, 0);

  vm.select("live42");
  vm.toggleCompare("live41");
  assert.equal(vm.commit(true), "reopen");
  assert.equal(storage.getItem(comparisonKey("live42")), "live41");

  vm.select("ptu50");
  assert.equal(vm.commit(false), "reopen");
  assert.equal(storage.getItem(comparisonKey("ptu50")), "");
  vm.toggleCompare("live42");
  assert.equal(vm.commit(true), "apply");
  state.appliedCompareId = "live42";
  assert.equal(vm.commit(true), "close");
  // The persisted choice is what the next selection resolves to.
  vm.select("live41");
  vm.select("ptu50");
  assert.equal(state.compareId, "live42");
});

test("commit still answers when storage refuses writes", () => {
  const { vm } = setup({ storage: brokenStorage, active: { id: "ptu50" } });
  vm.open();
  assert.equal(vm.commit(true), "close");
  assert.doesNotThrow(() => vm.rememberActive({ id: "x" }));
});

test("removing the compare target clears it and every baseline choice naming it", async () => {
  const storage = memoryStorage({
    [comparisonKey("live41")]: "x",
    [comparisonKey("live42")]: "live41",
    [comparisonKey("ptu50")]: "live41",
  });
  const { vm, state, db } = setup({ storage, active: { id: "ptu50" } });
  vm.open();
  assert.equal(state.compareId, "live41");
  assert.equal(await vm.remove("live41"), false);
  assert.deepEqual(db.removed, ["live41"]);
  assert.equal(state.compareId, "");
  assert.equal(state.selectedId, "ptu50");
  assert.deepEqual(Object.fromEntries(storage.map), {
    [comparisonKey("live42")]: "",
    [comparisonKey("ptu50")]: "",
  });
  assert.deepEqual(state.versions.map((x) => x.id), ["live42", "ptu50"]);
});

test("removing a chosen baseline leaves none, not the install's previous", async () => {
  const storage = memoryStorage({ [comparisonKey("ptu50")]: "live42" });
  const { vm, state } = setup({
    storage,
    active: { id: "ptu50" },
    installs: [{ id: "ptu50", folder: "F", previous: "live41" }],
    snapshots: { live41: { catalog: {} }, live42: { catalog: {} } },
  });
  vm.open();
  await vm.loadComparison();
  assert.equal(state.compareId, "live42");
  assert.equal(await vm.remove("live42"), true);
  assert.equal(state.compareId, "");
  assert.equal(vm.resolvedCompareFor("ptu50"), "");
  assert.deepEqual(await vm.loadComparison(), { info: undefined, older: null });
  assert.equal(state.appliedCompareId, state.compareId);
});

test("removing the selected version falls back to the active one, else the newest", async () => {
  const { vm, state } = setup({ active: { id: "live41" }, installs: [{ id: "live41", folder: "F", previous: "live42" }] });
  vm.select("live42");
  await vm.remove("live42");
  assert.equal(state.selectedId, "live41");
  // The install's previous pointed at the removed version.
  assert.equal(state.compareId, "");
  assert.equal(state.installs[0].previous, undefined);

  const other = setup({ active: {} });
  other.vm.select("ptu50");
  await other.vm.remove("ptu50");
  assert.equal(other.state.selectedId, "live42");
  await other.vm.remove("live42");
  await other.vm.remove("live41");
  assert.equal(other.state.selectedId, "");
});

test("remove reports when the applied comparison must be applied again", async () => {
  const { vm, state } = setup({ active: { id: "ptu50" } });
  state.appliedCompareId = "live41";
  assert.equal(await vm.remove("live42"), false);
  assert.equal(await vm.remove("live41"), true);
});

test("remove survives storage that throws", async () => {
  const { vm, state } = setup({ storage: brokenStorage, active: { id: "ptu50" } });
  vm.select("live42");
  await vm.remove("live42");
  assert.equal(state.selectedId, "ptu50");
});

test("loadComparison applies the open version's baseline when its snapshot loads", async () => {
  const older = { catalog: {} };
  const storage = memoryStorage({ [comparisonKey("ptu50")]: "live42" });
  const { vm, state } = setup({ storage, active: { id: "ptu50" }, snapshots: { live42: older } });
  assert.deepEqual(await vm.loadComparison(), { info: LIVE42, older });
  assert.equal(state.appliedCompareId, "live42");

  storage.setItem(comparisonKey("ptu50"), "live41");
  assert.deepEqual(await vm.loadComparison(), { info: LIVE41, older: undefined });
  assert.equal(state.appliedCompareId, "");

  storage.setItem(comparisonKey("ptu50"), "");
  assert.deepEqual(await vm.loadComparison(), { info: undefined, older: null });
});

test("importSnapshot saves imports but keeps an install's own snapshot", async () => {
  const archive = { layout: 7, build: "6.0", size: 1, hash: "c".repeat(64) };
  const id = identityKey(archive);
  const { vm, state, db } = setup();
  const info = await vm.importSnapshot({ archive, channel: "LIVE" });
  assert.equal(info.id, id);
  assert.equal(db.saved.length, 1);
  assert.equal(state.selectedId, id);
  assert.deepEqual([state.statusMessage, state.statusTone], ["Imported LIVE / imported", "info"]);

  const local = setup({ versions: [LIVE41, { id, label: "LIVE / 6.0" }], installs: [{ id, folder: "F" }] });
  await local.vm.importSnapshot({ archive, channel: "LIVE" });
  assert.equal(local.db.saved.length, 0);
  assert.equal(local.state.statusMessage, "Already indexed LIVE / 6.0");
});

test("an import of the install's own archive is the install's, whatever build it was filed under", async () => {
  const archive = { layout: 8, build: "guid-6", size: 1, hash: "c".repeat(64) };
  const id = identityKey(archive);
  const mine = () => setup({ versions: [LIVE41, { id, label: "LIVE / 6.0" }], installs: [{ id: "live41", folder: "E" }, { id, folder: "F" }] });
  // The web player, handed only Data.p4k, files the same archive without a build.
  const fromWeb = mine();
  const info = await fromWeb.vm.importSnapshot({ archive: { ...archive, build: null }, channel: "Data.p4k" });
  assert.equal(info.id, id);
  assert.equal(fromWeb.db.saved.length, 0);
  assert.deepEqual([fromWeb.state.selectedId, fromWeb.state.statusMessage], [id, "Already indexed LIVE / 6.0"]);
  // Another archive, or the same one indexed in an older layout, is an import of its own.
  for (const other of [{ ...archive, size: 2 }, { ...archive, hash: "d".repeat(64) }, { ...archive, layout: 7 }]) {
    const imported = mine();
    await imported.vm.importSnapshot({ archive: other, channel: "LIVE" });
    assert.equal(imported.db.saved.length, 1, JSON.stringify(other));
    assert.equal(imported.state.statusMessage, "Imported LIVE / imported");
  }
});

test("rememberActive stores the open version, or a given selection", () => {
  const storage = memoryStorage();
  const { vm, state } = setup({ storage, active: { id: "a", folder: "F" } });
  vm.rememberActive();
  assert.equal(storage.getItem(activeKey), '{"id":"a","folder":"F"}');
  state.active = { id: "b" };
  vm.rememberActive({ folder: "G" });
  assert.equal(storage.getItem(activeKey), '{"folder":"G"}');
});

test("armRemove takes a second click, and says when a removal cannot be undone", () => {
  const { vm, state } = setup({ active: { id: "ptu50" }, installs: [{ id: "live42", folder: "F" }] });
  vm.open();
  assert.equal(vm.armRemove("live41", "LIVE / 4.1"), false);
  assert.equal(state.removeArmed, "live41");
  assert.equal(state.statusTone, "warn");
  assert.match(state.statusMessage, /^Click again to remove LIVE \/ 4\.1\. It cannot be recovered/);
  // Arming another version moves the wait there.
  assert.equal(vm.armRemove("live42", "LIVE / 4.2"), false);
  assert.match(state.statusMessage, /Adding its installation again indexes it anew/);
  assert.equal(vm.armRemove("live42", "LIVE / 4.2"), true);
  assert.equal(state.removeArmed, "");
  // Anything else done in between gives the removal up.
  vm.armRemove("live41", "LIVE / 4.1");
  vm.select("live42");
  assert.equal(state.removeArmed, "");
  assert.equal(vm.armRemove("live41", "LIVE / 4.1"), false);
  vm.open();
  assert.equal(state.removeArmed, "");
});

test("closing the version dialog while a selection prepares cancels the switch", async () => {
  const { db, vm } = setup();
  const shell = { openVersions: {}, versionManager: {} };
  const ready = Promise.withResolvers(), opened = [];
  const dialog = versionDialog({ db, vm, shell, addInstall() {}, openVersion: id => opened.push(id),
    prepareSelection: () => ready.promise });
  dialog.openManager();
  shell.versionManager.value.actions.commit();
  assert.equal(vm.busy.peek(), true);
  vm.close();
  ready.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(opened, []);
  assert.equal(vm.busy.peek(), false);
});
