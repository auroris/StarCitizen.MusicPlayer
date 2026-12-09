// Sync points and entry points of the music engine, without an engine:
// plain catalog stubs and voice windows.
import test from "node:test";
import assert from "node:assert/strict";
import { cueHash, nextGrid } from "../../../src/music-logic/engine/catalog.ts";
import { entryPoint, syncPoint } from "../../../src/music-logic/engine/sync.ts";

// Segment "s": entry 1000, exit 9000, cues ToLower 2500 and ToHigher 4000.
// Beats every 1000 samples from the entry cue, bars of 4000, grid of 1500.
const UNITS = { NextBeat: 1000, NextBar: 4000, NextGrid: 1500 };
const catalog = (segments) => ({
  segment: (id) => segments[id],
  gridPoint: (id, sync, barAt, lo) => nextGrid(UNITS[sync], barAt, lo),
});
const cat = catalog({
  s: { entry: 1000, exit: 9000, marks: [{ name: "ToLower", at: 2500 }, { name: "ToHigher", at: 4000 }] },
  e: { entry: 1000, exit: 9000, marks: [{ name: "AtEntry", at: 1000 }] },
  u: { entry: 0, exit: 9000, marks: [{ name: "B", at: 6000 }, { name: "A", at: 3000 }] },
});
// A voice of "s" whose time 0 lands on 10000.
const voice = (o = {}) => ({ id: "v1", kind: "segment", segment: "s", origin: 10000, entryAt: 11000, exitAt: 19000, stopAt: 19900, ...o });
const hit = (at, cue = null, item = "v1") => ({ at, item, cue, fallback: false });
const hiHash = cueHash("ToHigher");

test("syncPoint finds the first point of each way of leaving in the piece", () => {
  const v = voice();
  const cases = [
    ["Immediate", null, 12000, { at: 12000, item: null, cue: null, fallback: false }],
    ["NextBeat", null, 12000, hit(12000)],
    ["NextBeat", null, 12001, hit(13000)],
    ["NextBar", null, 12000, hit(15000)],
    ["NextGrid", null, 12000, hit(12500)],
    ["NextMarker", null, 12000, hit(12500, { name: "ToLower", at: 12500 })],
    ["NextMarker", hiHash, 12000, hit(14000, { name: "ToHigher", at: 14000 })],
    ["NextMarker", null, 14001, hit(19000), "the exit cue counts as a cue"],
    ["NextMarker", null, 5000, hit(11000), "so does the entry cue"],
    ["NextUserMarker", null, 12000, hit(12500, { name: "ToLower", at: 12500 })],
    ["NextUserMarker", hiHash, 12000, hit(14000, { name: "ToHigher", at: 14000 })],
    ["EntryMarker", null, 11000, hit(11000)],
    ["ExitMarker", null, 12000, hit(19000)],
    ["SomethingElse", null, 12000, hit(19000), "anything else waits for the exit cue"],
  ];
  for (const [sync, filter, earliest, expected, why = sync] of cases)
    assert.deepEqual(syncPoint(cat, { sync, filter }, earliest, [v]), expected, why);
});

test("syncPoint: a custom cue beats the entry cue at the same time; custom cues go in catalog order", () => {
  const v = voice({ segment: "e" });
  assert.deepEqual(syncPoint(cat, { sync: "NextMarker", filter: null }, 11000, [v]), hit(11000, { name: "AtEntry", at: 11000 }));
  const u = voice({ segment: "u", entryAt: 10000 });
  assert.deepEqual(syncPoint(cat, { sync: "NextUserMarker", filter: null }, 10000, [u]), hit(16000, { name: "B", at: 16000 }), "the first listed that is not past");
  assert.deepEqual(syncPoint(cat, { sync: "NextMarker", filter: null }, 10500, [u]), hit(13000, { name: "A", at: 13000 }), "the earliest");
});

test("syncPoint keeps to a piece's window and searches the next candidate", () => {
  const cut = voice({ stopAt: 13000 });
  const queued = voice({ id: "v2", origin: 18000, entryAt: 19000, exitAt: 27000, stopAt: 27900 });
  assert.deepEqual(syncPoint(cat, { sync: "NextBar", filter: null }, 12000, [cut, queued]), hit(19000, null, "v2"), "a point past the stop does not count");
  assert.deepEqual(syncPoint(cat, { sync: "EntryMarker", filter: null }, 12000, [voice(), queued]), hit(19000, null, "v2"));
  const bridge = voice({ id: "b", kind: "bridge" });
  assert.deepEqual(syncPoint(cat, { sync: "ExitMarker", filter: null }, 12000, [null, bridge, queued]), hit(27000, null, "v2"), "bridges and gaps skipped");
  assert.deepEqual(syncPoint(cat, { sync: "NextBeat", filter: null }, 20000, [voice()]).fallback, true, "earliest past the window");
});

test("syncPoint falls back to where the lane's last piece ends, else to earliest", () => {
  const cur = voice(),
    next = voice({ id: "v2", origin: 18000, entryAt: 19000, exitAt: 27000, stopAt: 26000 }),
    way = { sync: "NextUserMarker", filter: cueHash("Nowhere") };
  assert.deepEqual(syncPoint(cat, way, 12000, [cur], { cur }), { at: 19000, item: "v1", cue: null, fallback: true });
  assert.deepEqual(syncPoint(cat, way, 12000, [cur, next], { cur, next }), { at: 26000, item: "v2", cue: null, fallback: true }, "the queued segment, to its stop");
  assert.deepEqual(syncPoint(cat, way, 12000, [cur], { cur, next: { ...next, kind: "bridge" } }).item, "v1", "a queued bridge is not the last piece");
  assert.deepEqual(syncPoint(cat, way, 20000, [cur], { cur }), { at: 20000, item: null, cue: null, fallback: true });
  assert.deepEqual(syncPoint(cat, way, 12000, []), { at: 12000, item: null, cue: null, fallback: true });
});

// Destination "d": entry 500, exit 7000; the cue at 7500 is past the exit.
const dcat = catalog({
  d: { entry: 500, exit: 7000, marks: [{ name: "ToLower", at: 1000 }, { name: "ToHigher", at: 2000 }, { name: "Other", at: 3000 }, { name: "Late", at: 7500 }] },
});
const rule = (entry, o = {}) => ({ entry, preEntry: true, filter: null, matchCue: false, ...o });
function enter(b, o = {}, draw = 0.6) {
  const keys = [],
    counts = [];
  const rng = (key) => (keys.push(key), () => draw);
  const out = entryPoint(dcat, "d", b, { rng, root: "MUSIC", key: 42, count: (w) => counts.push(w), ...o });
  return { ...out, keys, counts };
}

test("entryPoint per destination entry type", () => {
  const cases = [
    ["entry cue", rule("EntryMarker"), {}, { at: 500, pre: true, fallback: false }],
    ["last exit", rule("LastExitTime"), { lastExits: { d: 3000 } }, { at: 3000, pre: false, fallback: false }],
    ["no last exit yet", rule("LastExitTime"), { lastExits: {} }, { at: 500, pre: true, fallback: false }],
    ["last exit past the exit cue", rule("LastExitTime"), { lastExits: { d: 7000 } }, { at: 500, pre: true, fallback: false }],
    ["same time", rule("SameTime"), { source: { origin: 10000 }, boundary: 12500 }, { at: 2500, pre: false, fallback: false }],
    ["same time without a source", rule("SameTime"), { boundary: 12500 }, { at: 500, pre: true, fallback: false }],
    ["random custom cue", rule("RandomUserMarker"), {}, { at: 2000, pre: false, fallback: false }],
    ["random cue, entry included", rule("RandomMarker"), {}, { at: 2000, pre: false, fallback: false }],
    ["random cue by name", rule("RandomMarker", { filter: cueHash("Other") }), {}, { at: 3000, pre: false, fallback: false }],
    ["matching the source cue", rule("RandomUserMarker", { matchCue: true }), { cue: { name: "ToLower" } }, { at: 1000, pre: false, fallback: false }],
    ["no cue named like the source's", rule("RandomUserMarker", { matchCue: true }), { cue: { name: "Nope" } }, { at: 2000, pre: false, fallback: false }],
  ];
  for (const [why, b, o, expected] of cases) {
    const { at, pre, mid, fallback, counts } = enter(b, o);
    assert.deepEqual({ at, pre, fallback }, expected, why);
    assert.equal(mid, !expected.pre, why + ": entered part-way, or with its pre-entry");
    assert.deepEqual(counts, [], why);
  }
});

test("entryPoint draws a random cue from its keyed source only when there is a choice", () => {
  assert.deepEqual(enter(rule("RandomUserMarker")).keys, ["m|MUSIC|42|d"]);
  assert.deepEqual(enter(rule("RandomUserMarker"), {}, 0).at, 1000);
  assert.deepEqual(enter(rule("RandomUserMarker"), {}, 0.999).at, 3000, "the cue past the exit is never drawn");
  for (const type of ["EntryMarker", "SameTime", "LastExitTime"]) assert.deepEqual(enter(rule(type), { boundary: 0 }).keys, [], type);
});

test("entryPoint counts what it cannot do", () => {
  const past = enter(rule("SameTime"), { source: { origin: 0 }, boundary: 9000 });
  assert.deepEqual([past.at, past.pre, past.counts], [500, true, ["same time past exit"]]);
  const missing = enter(rule("RandomUserMarker", { filter: cueHash("Nowhere") }));
  assert.deepEqual([missing.at, missing.pre, missing.keys, missing.counts], [500, true, [], ["random marker missing"]]);
  const odd = enter(rule("Weird", { preEntry: false }));
  assert.deepEqual([odd.at, odd.pre, odd.fallback, odd.counts], [500, false, true, ["Weird entry"]]);
});
