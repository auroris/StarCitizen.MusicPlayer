import test from "node:test";
import assert from "node:assert/strict";
import {
  channelTone,
  describeVersionEntry,
  parseVersionMeta,
  primaryActionState,
  newestFirst,
  shortVersionLabel,
  sortVersions,
} from "../public/version-manager-view.js";
import { versionStore } from "../public/version-store.js";

// Just enough of IndexedDB to run the v1 -> v2 upgrade. A throw in an upgrade handler aborts the open.
function fakeIndexedDB(catalogRows) {
  const stores = { catalog: { rows: catalogRows } };
  const db = {
    objectStoreNames: { contains: (name) => name in stores },
    createObjectStore(name, options) {
      const rows = new Map();
      return (stores[name] = { rows, put: (value, key) => rows.set(options?.keyPath ? value[options.keyPath] : key, value) });
    },
    deleteObjectStore(name) { delete stores[name]; },
  };
  return {
    stores,
    open() {
      const request = { result: db };
      request.transaction = { objectStore: (name) => ({ openCursor() {
        const cursor = {};
        let i = 0;
        const step = () => queueMicrotask(() => {
          const row = stores[name].rows[i++];
          cursor.result = row && { key: row[0], value: row[1], continue: step };
          try { cursor.onsuccess(); } catch (e) { request.failed = e; }
        });
        step();
        return cursor;
      } }) };
      setTimeout(() => {
        request.onupgradeneeded();
        setTimeout(() => (request.failed ? request.onerror() : request.onsuccess()));
      });
      return request;
    },
  };
}

test("versionStore upgrade skips saved indexes it cannot convert", async (t) => {
  const good = {
    format: "sc-music-index", version: 1, channel: "LIVE",
    archive: { layout: 5, build: null, size: 1, hash: "a".repeat(64) },
    catalog: { build: "4.0.1", events: [], segments: [], objects: {}, media: {} },
  };
  const fake = fakeIndexedDB([
    ["D:\\Games\\StarCitizen\\LIVE", { key: "not json", catalog: {} }],
    [["import", "broken"], {}],
    [["import", "good"], good],
  ]);
  const previous = globalThis.indexedDB;
  globalThis.indexedDB = fake;
  t.after(() => { globalThis.indexedDB = previous; });
  t.mock.method(console, "warn", () => {});
  await versionStore();
  assert.equal("catalog" in fake.stores, false);
  assert.deepEqual([...fake.stores.versions.rows.values()].map((v) => v.label), ["LIVE / 4.0.1"]);
  assert.equal(fake.stores.installs.rows.size, 0);
});

test("parseVersionMeta handles both enriched records and legacy label-only rows", () => {
  assert.deepEqual(
    parseVersionMeta({ id: "v1", label: "PTU / 5.0.203.55743" }),
    {
      id: "v1",
      label: "PTU / 5.0.203.55743",
      channel: "PTU",
      build: "5.0.203.55743",
      cues: null,
      recordings: null,
    },
  );
  assert.deepEqual(
    parseVersionMeta({
      id: "v2",
      label: "LIVE / 4.10.201.48085",
      channel: "LIVE",
      build: "4.10.201.48085",
      cues: 396,
      recordings: 1420,
    }),
    {
      id: "v2",
      label: "LIVE / 4.10.201.48085",
      channel: "LIVE",
      build: "4.10.201.48085",
      cues: 396,
      recordings: 1420,
    },
  );
});

test("channelTone and shortVersionLabel classify channels and compact builds", () => {
  assert.equal(channelTone("LIVE"), "live");
  assert.equal(channelTone("PTU"), "ptu");
  assert.equal(channelTone("EPTU"), "ptu");
  assert.equal(channelTone("TECH-PREVIEW"), "other");

  assert.equal(
    shortVersionLabel({ channel: "PTU", build: "5.0.203.55743" }),
    "PTU 5.0",
  );
  assert.equal(
    shortVersionLabel({ channel: "LIVE", build: "4.10.201.48085" }),
    "LIVE 4.10",
  );
  assert.equal(
    shortVersionLabel({ channel: "LIVE", build: "abcdef12" }),
    "LIVE abcdef12",
  );
});

test("sortVersions orders versions descending with natural numeric comparison", () => {
  const sorted = sortVersions([
    { id: "a", label: "LIVE / 4.2.0" },
    { id: "b", label: "LIVE / 4.10.0" },
    { id: "c", label: "PTU / 5.0.1" },
  ]);
  assert.deepEqual(
    sorted.map((v) => v.id),
    ["c", "b", "a"],
  );
});

test("newestFirst orders by build number, whatever the channel", () => {
  const sorted = newestFirst([
    { id: "tech", label: "TECH-PREVIEW / 4.0.1" },
    { id: "hash", label: "LIVE / abcdef12" },
    { id: "live", label: "LIVE / 4.3.1" },
    { id: "ptu", label: "PTU / 4.2.0" },
    { id: "live10", channel: "LIVE", build: "4.10.201.48085", label: "LIVE / 4.10.201.48085" },
    { id: "ptu10", label: "PTU / 4.10.201.48085" },
    { id: "legacy", label: "LIVE-4.9.0.1" },
  ]);
  // The same build in two channels falls back to the label; no number goes last.
  assert.deepEqual(sorted.map((v) => v.id), ["ptu10", "live10", "legacy", "live", "ptu", "tech", "hash"]);
});

test("describeVersionEntry distinguishes local audio installs from index-only snapshots", () => {
  const installs = [
    { id: "ptu", folder: "D:\\Games\\StarCitizen\\PTU" },
    { id: "live", folder: "D:\\Games\\StarCitizen\\LIVE" },
  ];

  const activeAudio = describeVersionEntry(
    { id: "ptu", label: "PTU / 5.0.203.55743", cues: 418 },
    {
      installs,
      activeId: "ptu",
      activeFolder: "D:\\Games\\StarCitizen\\PTU",
      audioAvailable: true,
    },
  );
  assert.equal(activeAudio.isActive, true);
  assert.equal(activeAudio.hasAudio, true);
  assert.equal(activeAudio.subtitle, "D:\\Games\\StarCitizen\\PTU");

  const missingFolderActive = describeVersionEntry(
    { id: "ptu", label: "PTU / 5.0.203.55743" },
    { installs, activeId: "ptu", audioAvailable: false },
  );
  assert.equal(missingFolderActive.hasAudio, false);
  assert.equal(missingFolderActive.subtitle, "Saved folder unavailable");

  const importedSnapshot = describeVersionEntry(
    { id: "old", label: "LIVE / 4.0.142.19804", cues: 362 },
    { installs, activeId: "ptu", audioAvailable: true },
  );
  assert.equal(importedSnapshot.isActive, false);
  assert.equal(importedSnapshot.hasAudio, false);
  assert.equal(importedSnapshot.subtitle, "362 cues · exported snapshot");
});

test("primaryActionState adapts label and mode to switching, comparing, or no-op", () => {
  const ptu = { id: "ptu", channel: "PTU", build: "5.0.203.55743" };
  const live = { id: "live", channel: "LIVE", build: "4.10.201.48085" };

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
