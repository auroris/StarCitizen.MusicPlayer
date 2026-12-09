import assert from "node:assert/strict";
import test from "node:test";
import { snapshot, encodeSnapshot, readSnapshot, parseSnapshot, snapshotCues, storedSnapshotCues, libraryDiff, identityKey } from "../public/index-snapshot.js";
import { versionSummary } from "../public/version-store.js";

function fixture(folder = "LIVE") {
  const source = { channel: "LIVE", key: JSON.stringify([5, folder, "build-id", 4096, "a".repeat(64)]) };
  const audio = "audio/12.wav";
  const catalog = {
    build: "4.10", gameSync: {}, objects: {}, events: [],
    segments: [{ id: "8", tracks: [{ clips: [{ sourceID: "12", fSrcDuration: 1 }] }] }],
    media: { 12: { audio } },
    entries: { [audio]: { offset: 42, size: 128, packed: 128, encrypted: false, method: 0 } },
  };
  return snapshot(source, catalog);
}

test("music index round trip retains the catalog and portable archive identity", () => {
  const older = fixture();
  assert.deepEqual(parseSnapshot(JSON.stringify(older)), older);
  assert.equal(identityKey(older.archive), identityKey(fixture("elsewhere").archive));
  older.catalog.entries["audio/12.wav"].packed = 4096;
  assert.throws(() => parseSnapshot(JSON.stringify(older)), /offsets/);
  older.version++;
  assert.throws(() => parseSnapshot(JSON.stringify(older)), /unsupported/);
});

test("indexes of every layout from 5 load, with effect lists from 8; others are refused", () => {
  for (const layout of [5, 6, 7, 8, 9]) {
    const data = fixture();
    data.archive.layout = layout;
    assert.equal(parseSnapshot(JSON.stringify(data)).archive.layout, layout);
  }
  for (const layout of [4, 11]) {
    const data = fixture();
    data.archive.layout = layout;
    assert.throws(() => parseSnapshot(JSON.stringify(data)), /unsupported/);
  }
});

test("from layout 10 an index names its archive by its end records, and may keep its music's fingerprint", () => {
  const data = fixture();
  data.archive = { layout: 10, build: "build-id", size: 4096, files: 3, directorySize: 40 };
  assert.deepEqual(parseSnapshot(JSON.stringify(data)).archive, data.archive);
  assert.equal(identityKey(data.archive), JSON.stringify([10, "build-id", 4096, 3, 40]));
  data.archive.music = "c".repeat(64);
  assert.equal(parseSnapshot(JSON.stringify(data)).archive.music, data.archive.music);
  for (const archive of [
    { ...data.archive, music: "x" },
    { ...data.archive, files: undefined },
    { ...data.archive, directorySize: -1 },
    { ...data.archive, hash: "a".repeat(64) },
  ])
    assert.throws(() => parseSnapshot(JSON.stringify({ ...data, archive })), /unsupported/);
  // One of layout 9 still needs its tail's hash.
  const older = fixture();
  older.archive = { layout: 9, build: null, size: 4096, files: 3, directorySize: 40 };
  assert.throws(() => parseSnapshot(JSON.stringify(older)), /unsupported/);
});

test("index imports recognize gzip by content and accept nameless blobs", async () => {
  const data = fixture();
  assert.deepEqual(await readSnapshot(await encodeSnapshot(data)), data);
  assert.deepEqual(await readSnapshot(new Blob([JSON.stringify(data)])), data);
});

test("comparison uses cue and recording IDs across renames and shared clips", () => {
  const older = fixture(), current = fixture();
  const { catalog } = current;
  catalog.events.push({ name: "Play_Renamed", actions: [{ type: "CAkActionPlay", idExt: "8" }],
    stingers: [], conditionalBranches: [], directMedia: [] });
  const segments = new Map(catalog.segments.map(s => [s.id, s]));
  const compare = () => libraryDiff(snapshotCues(current), segments, catalog.media, older);
  assert.equal(compare().size, 0);
  catalog.media["13"] = {};
  catalog.segments[0].tracks[0].clips.push(...Array(2).fill({ sourceID: "13", fSrcDuration: 1 }));
  catalog.media["14"] = {};
  assert.deepEqual([...compare()], [
    ["8", { newCue: false, recordings: ["13"] }],
    ["part:14", { newCue: true, recordings: ["14"] }],
  ]);
});

test("import validates recording paths and channel counts", () => {
  const data = fixture(), rec = data.catalog.media[12];
  rec.channels = 65;
  assert.throws(() => parseSnapshot(JSON.stringify(data)), /channel/);
  rec.channels = 2;
  for (const path of ["audio/../12.wav", "sources/mods/JukeboxMusic/%2e%2e/12.ogg"]) {
    rec.audio = path;
    data.catalog.entries[path] = data.catalog.entries["audio/12.wav"];
    assert.throws(() => parseSnapshot(JSON.stringify(data)), /recording/);
    delete data.catalog.entries[path];
  }
  rec.audio = "sources/mods/JukeboxMusic/Track 1.ogg";
  data.catalog.entries[rec.audio] = data.catalog.entries["audio/12.wav"];
  assert.doesNotThrow(() => parseSnapshot(JSON.stringify(data)));
});

test("a stored snapshot's library is built once and shared by its readers", () => {
  const data = parseSnapshot(JSON.stringify(fixture()));
  const cues = storedSnapshotCues(data);
  assert.equal(storedSnapshotCues({ ...data }), cues, "keyed by the catalog, not the wrapper");
  assert.deepEqual(cues, snapshotCues(data));
  assert.notEqual(snapshotCues(data), cues, "snapshotCues still builds afresh");
  assert.equal(versionSummary(data).cues, cues.length);
});
