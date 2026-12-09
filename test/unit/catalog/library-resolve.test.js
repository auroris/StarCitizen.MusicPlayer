import test from "node:test";
import assert from "node:assert/strict";
import {
  directPart,
  impliedFor,
  resolveChoice,
  takesFor,
} from "../../../src/catalog/library-resolve.ts";
import { resolve as resolveMusic } from "../../../src/music-logic/model.ts";

test("directPart is a one-track, one-clip segment over a recording", () => {
  assert.deepEqual(directPart(7, "a/7.ogg", 2.5), {
    id: "part:7",
    bank: "",
    markers: {},
    durationMs: 2500,
    tracks: [
      {
        id: 7,
        trackType: null,
        clips: [
          {
            sourceID: 7,
            eventID: 0,
            cacheID: 0,
            audio: "a/7.ogg",
            trackID: 0,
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
  const authored = { id: 14, tracks: [] };
  const catalog = {
    segments: new Map([[14, authored]]),
    media: { 9: { audio: "m/9.ogg", durationSeconds: 3 } },
  };
  const cases = [
    [14, authored],
    ["part:9", directPart(9, "m/9.ogg", 3)],
    [9, directPart(9, "m/9.ogg", 3)],
    ["part:8", null],
    ["9", null],
    ["file:9", null],
    [15, null],
  ];
  for (const [id, expected] of cases)
    assert.deepEqual(resolveChoice(catalog, id), expected, id);
  assert.equal(resolveChoice(catalog, 14), authored, "the catalog's own object");
});

// A music switch container on one switch group: rows of [key, child].
const sw = (group, rows) => ({
  type: "CAkMusicSwitchCntr",
  pArguments: { AkGameSync: [{ ulGroup: group, eGroupType: { label: "Switch" } }] },
  AkDecisionTree: {
    pNodes: {
      Node: {
        key: 0,
        pNodes: { Node: rows.map(([key, audioNodeId]) => ({ key, audioNodeId })) },
      },
    },
  },
  children: rows.map((r) => r[1]),
});
const playlist = () => ({
  type: "CAkMusicRanSeqCntr",
  pPlayList: [{ AkMusicRanSeqPlaylistItem: { SegmentID: 0, NumChildren: 0, eRSType: { label: "None" } } }],
});

function graph() {
  const nodes = {
    10: sw(11, [[14, 12], [15, 13]]),
    12: playlist(),
    13: playlist(),
    16: playlist(),
  };
  nodes[12].parent = [10];
  nodes[13].parent = [10];
  return {
    nodes,
    segments: new Map([12, 13, 16, 17].map((id) => [id, { id }])),
    settings: { names: { 11: "Mode", 14: "Calm", 15: "Combat" } },
  };
}

test("impliedFor sets the switches on the way down to a segment", () => {
  const catalog = graph();
  const from = { groups: { 11: 14, Other: "x" }, parameters: { p: 1 } };
  const toP2 = impliedFor(catalog, 13, from);
  assert.equal(toP2.groups[11], 15);
  assert.equal(toP2.groups.Other, "x");
  assert.equal(resolveMusic(10, catalog.nodes, toP2, catalog.settings).target, 13);
  assert.deepEqual(from.groups, { 11: 14, Other: "x" }, "the starting state is left alone");
  assert.equal(impliedFor(catalog, 12, from).groups[11], 14);
});

test("impliedFor is null without names, an unknown segment or node, or no route", () => {
  const catalog = graph();
  const from = { groups: {}, parameters: {} };
  assert.equal(impliedFor({ ...catalog, settings: {} }, 13, from), null);
  assert.equal(impliedFor({ ...catalog, settings: undefined }, 13, from), null);
  assert.equal(impliedFor(catalog, 18, from), null);
  assert.equal(impliedFor(catalog, 17, from), null);
  // No switch row leads to an orphan under T.
  catalog.nodes[19] = playlist();
  catalog.nodes[19].parent = [10];
  catalog.segments.set(19, { id: 19 });
  assert.equal(impliedFor(catalog, 19, from), null);
});

const clip = (trackID, sourceID = "m" + trackID) => ({ trackID, sourceID });
const base = {
  id: "S",
  tracks: [
    { id: "plain", clips: [clip(0), clip(1), clip(2, "absent")] },
    { id: "switch", clips: [clip(0), clip(1)] },
  ],
};
const takeCatalog = (settings = {}) => ({
  media: { m0: {}, m1: {} },
  nodes: {
    switch: { SwitchParams: { uGroupID: 11, uDefaultSwitch: "a", arSwitchAssoc: ["a", "b"] } },
  },
  settings,
});

test("takesFor plays first takes and the take the game state selects", () => {
  const catalog = takeCatalog();
  const original = { custom: false, takes: { plain: 1, switch: 0 } };
  assert.deepEqual(takesFor(catalog, { groups: {} }, base, original), { plain: 0, switch: 0 });
  assert.deepEqual(takesFor(catalog, { groups: { 11: "b" } }, base, original), { plain: 0, switch: 1 });
});

test("takesFor follows a custom mix's pinned takes, switches included", () => {
  const catalog = takeCatalog();
  const sync = { groups: { 11: "b" } };
  const pinned = { custom: true, takes: { plain: 1, switch: 0 } };
  assert.deepEqual(takesFor(catalog, sync, base, pinned), { plain: 1, switch: 0 });
  // An unavailable take falls back to the first; an unpinned switch follows the game.
  const loose = { custom: true, takes: { plain: 2 } };
  assert.deepEqual(takesFor(catalog, sync, base, loose), { plain: 0, switch: 1 });
  // customTakes overrides the mix's own flag.
  assert.deepEqual(takesFor(catalog, sync, base, pinned, false), { plain: 0, switch: 1 });
  assert.deepEqual(takesFor(catalog, sync, null, pinned), {});
});
