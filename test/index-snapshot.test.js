import assert from "node:assert/strict";
import test from "node:test";
import { snapshot, parseSnapshot, snapshotCues, libraryDiff, identityKey } from "../public/index-snapshot.js";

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
