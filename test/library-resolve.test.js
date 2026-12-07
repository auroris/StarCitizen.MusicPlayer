import test from "node:test";
import assert from "node:assert/strict";
import {
  directPart,
  impliedFor,
  resolveChoice,
  takesFor,
} from "../public/library-resolve.js";
import { resolve as resolveMusic } from "../public/music-logic.js";

test("directPart is a one-track, one-clip segment over a recording", () => {
  assert.deepEqual(directPart("7", "a/7.ogg", 2.5), {
    id: "part:7",
    durationMs: 2500,
    tracks: [
      {
        id: "7",
        clips: [
          {
            sourceID: "7",
            audio: "a/7.ogg",
            trackID: "0",
            fPlayAt: 0,
            fBeginTrimOffset: 0,
            fEndTrimOffset: 0,
            fSrcDuration: 2500,
          },
        ],
      },
    ],
  });
});

test("resolveChoice finds authored segments, then recordings, else null", () => {
  const authored = { id: "S1", tracks: [] };
  const catalog = {
    segments: new Map([["S1", authored]]),
    media: { 9: { audio: "m/9.ogg", durationSeconds: 3 } },
  };
  const cases = [
    ["S1", authored],
    ["part:9", directPart("9", "m/9.ogg", 3)],
    ["9", directPart("9", "m/9.ogg", 3)],
    ["part:8", null],
    ["S2", null],
  ];
  for (const [id, expected] of cases)
    assert.deepEqual(resolveChoice(catalog, id), expected, id);
  assert.equal(resolveChoice(catalog, "S1"), authored, "the catalog's own object");
});

// A music switch container on one switch group: rows of [key, child].
const sw = (group, rows) => ({
  type: "CAkMusicSwitchCntr",
  pArguments: { AkGameSync: [{ ulGroup: group, eGroupType: { label: "Switch" } }] },
  AkDecisionTree: {
    pNodes: {
      Node: {
        key: "0",
        pNodes: { Node: rows.map(([key, audioNodeId]) => ({ key, audioNodeId })) },
      },
    },
  },
  children: rows.map((r) => r[1]),
});
const playlist = () => ({
  type: "CAkMusicRanSeqCntr",
  pPlayList: [{ AkMusicRanSeqPlaylistItem: { SegmentID: "0", NumChildren: "0", eRSType: { label: "None" } } }],
});

function graph() {
  const nodes = {
    T: sw("G", [["S1", "P1"], ["S2", "P2"]]),
    P1: playlist(),
    P2: playlist(),
    Loose: playlist(),
  };
  nodes.P1.parent = ["T"];
  nodes.P2.parent = ["T"];
  return {
    nodes,
    segments: new Map(["P1", "P2", "Loose", "NoNode"].map((id) => [id, { id }])),
    settings: { names: { G: "Mode", S1: "Calm", S2: "Combat" } },
  };
}

test("impliedFor sets the switches on the way down to a segment", () => {
  const catalog = graph();
  const from = { groups: { G: "S1", Other: "x" }, parameters: { p: 1 } };
  const toP2 = impliedFor(catalog, "P2", from);
  assert.equal(toP2.groups.G, "S2");
  assert.equal(toP2.groups.Other, "x");
  assert.equal(resolveMusic("T", catalog.nodes, toP2, catalog.settings).target, "P2");
  assert.deepEqual(from.groups, { G: "S1", Other: "x" }, "the starting state is left alone");
  assert.equal(impliedFor(catalog, "P1", from).groups.G, "S1");
});

test("impliedFor is null without names, an unknown segment or node, or no route", () => {
  const catalog = graph();
  const from = { groups: {}, parameters: {} };
  assert.equal(impliedFor({ ...catalog, settings: {} }, "P2", from), null);
  assert.equal(impliedFor({ ...catalog, settings: undefined }, "P2", from), null);
  assert.equal(impliedFor(catalog, "Missing", from), null);
  assert.equal(impliedFor(catalog, "NoNode", from), null);
  // No switch row leads to an orphan under T.
  catalog.nodes.Orphan = playlist();
  catalog.nodes.Orphan.parent = ["T"];
  catalog.segments.set("Orphan", { id: "Orphan" });
  assert.equal(impliedFor(catalog, "Orphan", from), null);
});

const clip = (trackID, sourceID = "m" + trackID) => ({ trackID, sourceID });
const base = {
  id: "S",
  tracks: [
    { id: "plain", clips: [clip("0"), clip("1"), clip("2", "absent")] },
    { id: "switch", clips: [clip("0"), clip("1")] },
  ],
};
const takeCatalog = (settings = {}) => ({
  media: { m0: {}, m1: {} },
  nodes: {
    switch: { SwitchParams: { uGroupID: "G", uDefaultSwitch: "a", arSwitchAssoc: ["a", "b"] } },
  },
  settings,
});

test("takesFor plays first takes and the take the game state selects", () => {
  const catalog = takeCatalog();
  const original = { custom: false, takes: { plain: "1", switch: "0" } };
  assert.deepEqual(takesFor(catalog, { groups: {} }, base, original), { plain: "0", switch: "0" });
  assert.deepEqual(takesFor(catalog, { groups: { G: "b" } }, base, original), { plain: "0", switch: "1" });
});

test("takesFor follows a custom mix's pinned takes, switches included", () => {
  const catalog = takeCatalog();
  const sync = { groups: { G: "b" } };
  const pinned = { custom: true, takes: { plain: "1", switch: "0" } };
  assert.deepEqual(takesFor(catalog, sync, base, pinned), { plain: "1", switch: "0" });
  // An unavailable take falls back to the first; an unpinned switch follows the game.
  const loose = { custom: true, takes: { plain: "2" } };
  assert.deepEqual(takesFor(catalog, sync, base, loose), { plain: "0", switch: "1" });
  // customTakes overrides the mix's own flag.
  assert.deepEqual(takesFor(catalog, sync, base, pinned, false), { plain: "0", switch: "1" });
  assert.deepEqual(takesFor(catalog, sync, null, pinned), {});
});
