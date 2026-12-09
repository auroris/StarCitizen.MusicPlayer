import test from "node:test";
import assert from "node:assert/strict";
import { chooseStartup, openInstall, resolveStartup } from "../../../src/ui/shell/desktop-startup.ts";
import { identityKey } from "../../../src/catalog/index-snapshot.ts";

const hash = (c) => c.repeat(64);
// Install keys carry the folder; identities drop it.
const installKey = (layout, folder, build, h) => JSON.stringify([layout, folder, build, 10, h]);
const idOf = (layout, build, h) => identityKey({ layout, build, size: 10, hash: h });

const LIVE = "D:\\Games\\StarCitizen\\LIVE";
const PTU = "D:\\Games\\StarCitizen\\PTU";
const liveSource = (layout = 7) => ({ folder: LIVE, channel: "LIVE", key: installKey(layout, LIVE, "4.1", hash("a")) });
const liveId = (layout = 7) => idOf(layout, "4.1", hash("a"));
const ptuId = idOf(7, "5.0", hash("b"));

const snap = (layout, origin = "local", label = "x") => ({
  archive: { layout }, origin, label, channel: "LIVE",
  catalog: { entries: { [label]: 1 }, build: label },
});

function fakeApi({ installs = {}, defaultInstall = null, mounts = () => true } = {}) {
  const calls = [];
  return {
    calls,
    async mount(key, entries) {
      calls.push(["mount", key, entries]);
      return key === null ? true : mounts(key, entries);
    },
    async install(folder) {
      calls.push(["install", folder]);
      if (folder === false) return defaultInstall;
      const found = installs[folder];
      if (found instanceof Error) throw found;
      return found ?? null;
    },
  };
}

function fakeDb({ snapshots = {}, versions = [], installs = [] } = {}) {
  const db = {
    snapshots: { ...snapshots },
    versionRows: [...versions],
    installRows: [...installs],
    saved: [],
    async get(id) { return db.snapshots[id]; },
    async save(data, install) {
      db.saved.push([data, install]);
      db.snapshots[install.id] = data;
      if (!db.versionRows.some((v) => v.id === install.id)) db.versionRows.push({ id: install.id, label: "saved" });
      db.installRows = [...db.installRows.filter((i) => i.folder !== install.folder), install];
      return { id: install.id };
    },
    async versions() { return [...db.versionRows]; },
    async installs() { return [...db.installRows]; },
  };
  return db;
}

test("fresh profile with no install and no saved index has nothing to open", async () => {
  const api = fakeApi();
  const db = fakeDb();
  const seen = [];
  const result = await resolveStartup({
    api, db, active: {}, versions: [], installs: [],
    index: () => assert.fail("nothing to index"), onChoose: (c) => seen.push(c),
  });
  assert.equal(result.missing, true);
  assert.equal(result.source, null);
  assert.equal(result.current, undefined);
  assert.deepEqual(result.active, {});
  assert.equal(seen.length, 1);
  assert.deepEqual(api.calls, [["mount", null, undefined], ["install", false]]);
});

test("an install already indexed mounts from its local snapshot without saving", async () => {
  const id = liveId();
  const current = snap(7, "local", "live");
  const api = fakeApi({ installs: { [LIVE]: liveSource() } });
  const installs = [{ id, folder: LIVE }];
  const versions = [{ id, label: "LIVE / 4.1" }];
  const db = fakeDb({ snapshots: { [id]: current }, versions, installs });
  const result = await resolveStartup({
    api, db, active: { id, folder: LIVE }, versions, installs, index: () => assert.fail("no index"),
  });
  assert.equal(result.missing, false);
  assert.equal(result.indexed, false);
  assert.equal(result.current, current);
  assert.deepEqual(result.active, { id, folder: LIVE });
  assert.equal(result.versions, versions);
  assert.equal(db.saved.length, 0);
  assert.deepEqual(api.calls.at(-1), ["mount", liveSource().key, current.catalog.entries]);
});

test("an indexed install found in a new folder is recorded against that folder", async () => {
  const id = liveId();
  const current = snap(7);
  const moved = { ...liveSource(), folder: "E:\\SC\\LIVE" };
  const api = fakeApi({ defaultInstall: moved });
  const installs = [{ id, folder: LIVE, previous: "old" }];
  const db = fakeDb({ snapshots: { [id]: current }, versions: [{ id, label: "a" }], installs });
  const result = await resolveStartup({ api, db, active: {}, versions: [], installs, index: () => assert.fail() });
  assert.equal(result.indexed, false);
  assert.deepEqual(db.saved, [[current, { id, folder: "E:\\SC\\LIVE", previous: undefined }]]);
  assert.deepEqual(result.active, { id, folder: "E:\\SC\\LIVE" });
  assert.equal(result.installs.length, 2);
});

test("an install whose snapshot was imported (not local) is indexed again", async () => {
  const id = liveId();
  const fresh = snap(7, "local", "fresh");
  const api = fakeApi({ installs: { [LIVE]: liveSource() } });
  const installs = [{ id, folder: LIVE, previous: ptuId }];
  const db = fakeDb({ snapshots: { [id]: snap(7, "import") }, installs });
  const indexed = [];
  const result = await resolveStartup({
    api, db, active: { folder: LIVE }, versions: [], installs,
    index: async (source) => { indexed.push(source); return fresh; },
  });
  assert.deepEqual(indexed, [liveSource()]);
  assert.equal(result.indexed, true);
  assert.equal(result.current, fresh);
  // Same install, same id: its previous build is kept.
  assert.deepEqual(db.saved, [[fresh, { id, folder: LIVE, previous: ptuId }]]);
});

test("an install moved to a newer index layout is re-indexed, keeping the old id as previous", async () => {
  const oldId = liveId(6);
  const newId = liveId(7);
  const old = snap(6, "local", "old");
  const fresh = snap(7, "local", "fresh");
  const api = fakeApi({ installs: { [LIVE]: liveSource(7) } });
  const installs = [{ id: oldId, folder: LIVE }];
  const versions = [{ id: oldId, label: "LIVE / 4.1" }];
  const db = fakeDb({ snapshots: { [oldId]: old }, versions, installs });
  const chosen = [];
  const result = await resolveStartup({
    api, db, active: { id: oldId }, versions, installs,
    index: async () => fresh, onChoose: (c) => chosen.push(c),
  });
  // Remembered by id only, so the snapshot loop finds the install on disk.
  assert.deepEqual(chosen[0].active, { id: oldId });
  assert.equal(chosen[0].current, old);
  assert.deepEqual(chosen[0].source, liveSource(7));
  assert.equal(result.indexed, true);
  assert.deepEqual(db.saved, [[fresh, { id: newId, folder: LIVE, previous: oldId }]]);
  assert.deepEqual(result.active, { id: newId, folder: LIVE });
  assert.deepEqual(result.versions.map((v) => v.id), [oldId, newId]);
});

test("a snapshot-only version opens without audio, preferring the remembered one", async () => {
  const older = snap(7, "import", "older");
  const api = fakeApi();
  const versions = [{ id: ptuId, label: "PTU / 5.0" }, { id: liveId(), label: "LIVE / 4.1" }];
  const db = fakeDb({ snapshots: { [ptuId]: snap(7, "import"), [liveId()]: older }, versions });
  const result = await resolveStartup({ api, db, active: { id: liveId() }, versions, installs: [], index: () => assert.fail() });
  assert.equal(result.missing, false);
  assert.equal(result.source, undefined);
  assert.equal(result.current, older);
  assert.deepEqual(result.active, { id: liveId() });
  // A remembered id skips looking for the default install.
  assert.deepEqual(api.calls, [["mount", null, undefined]]);
});

test("snapshots that cannot be read are skipped for the next newest", async () => {
  const live = snap(7, "import", "live");
  const versions = [{ id: ptuId, label: "PTU / 5.0" }, { id: liveId(), label: "LIVE / 4.1" }];
  const db = fakeDb({ snapshots: { [liveId()]: live }, versions });
  const { active, current, source } = await chooseStartup({ api: fakeApi(), db, active: {}, versions, installs: [] });
  assert.deepEqual(active, { id: liveId() });
  assert.equal(current, live);
  assert.equal(source, null);
});

test("a remembered folder that is gone falls back to its saved snapshot", async () => {
  const id = liveId();
  const saved = snap(7, "local", "saved");
  const installs = [{ id, folder: LIVE }];
  const versions = [{ id: ptuId, label: "PTU / 5.0" }, { id, label: "LIVE / 4.1" }];
  const db = fakeDb({ snapshots: { [id]: saved, [ptuId]: snap(7, "import") }, versions, installs });
  const api = fakeApi({ installs: { [LIVE]: Error("gone") } });
  const result = await resolveStartup({ api, db, active: { folder: LIVE }, versions, installs, index: () => assert.fail() });
  assert.equal(result.source, null);
  assert.equal(result.current, saved);
  assert.deepEqual(result.active, { id });
  assert.equal(result.missing, false);
});

test("a fresh index that will not mount fails after reporting the choice", async () => {
  const fresh = snap(7, "local", "fresh");
  const api = fakeApi({ defaultInstall: liveSource(), mounts: () => false });
  const db = fakeDb();
  const chosen = [];
  await assert.rejects(
    resolveStartup({ api, db, active: {}, versions: [], installs: [], index: async () => fresh, onChoose: (c) => chosen.push(c) }),
    /Could not verify the local recording index/,
  );
  assert.deepEqual(chosen[0].source, liveSource());
  assert.equal(db.saved.length, 0);
});

test("openInstall reports a stale local snapshot that no longer mounts as indexed", async () => {
  const id = liveId();
  const stale = snap(7, "local", "stale");
  const fresh = snap(7, "local", "fresh");
  let attempts = 0;
  const api = fakeApi({ mounts: () => ++attempts > 1 });
  const installs = [{ id, folder: LIVE }];
  const db = fakeDb({ snapshots: { [id]: stale }, installs });
  const result = await openInstall({ api, db, source: liveSource(), versions: [], installs, index: async () => fresh });
  assert.equal(attempts, 2);
  assert.equal(result.indexed, true);
  assert.equal(result.current, fresh);
  assert.deepEqual(db.saved, [[fresh, { id, folder: LIVE, previous: undefined }]]);
});

test("without a remembered version the newest build opens, whatever its channel", async () => {
  const ids = { live: liveId(), ptu: ptuId, tech: idOf(7, "4.0.1", hash("c")) };
  const versions = [
    { id: ids.live, label: "LIVE / 4.3.1" },
    { id: ids.ptu, label: "PTU / 4.2.0" },
    { id: ids.tech, label: "TECH-PREVIEW / 4.0.1" },
  ];
  const snapshots = Object.fromEntries(Object.values(ids).map((id) => [id, snap(7, "import", id)]));
  const db = fakeDb({ snapshots, versions });
  const { active } = await chooseStartup({ api: fakeApi(), db, active: {}, versions, installs: [] });
  assert.deepEqual(active, { id: ids.live });
});

test("a fresh index that cannot be saved still opens, reported as unsaved", async () => {
  const fresh = snap(7, "local", "fresh");
  const api = fakeApi({ defaultInstall: liveSource() });
  const versions = [{ id: ptuId, label: "PTU / 5.0" }];
  const db = fakeDb({ versions });
  db.save = async () => { throw Error("QuotaExceededError"); };
  const result = await resolveStartup({ api, db, active: {}, versions, installs: [], index: async () => fresh });
  assert.equal(result.missing, false);
  assert.equal(result.indexed, true);
  assert.equal(result.unsaved, true);
  assert.equal(result.current, fresh);
  assert.deepEqual(result.active, { id: liveId(), folder: LIVE });
  // The lists stay as they were, since nothing was saved.
  assert.equal(result.versions, versions);
});
