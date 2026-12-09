// Pieces the session, engine catalog and advisor share: the epoch
// constructor, the silent-segment test and the container constants.
import test from "node:test";
import assert from "node:assert/strict";
import { MARGIN, RATE } from "../../../src/music-logic/engine/engine.ts";
import * as catalog from "../../../src/music-logic/engine/catalog.ts";
import { Catalog } from "../../../src/music-logic/engine/catalog.ts";
import { logicOnly } from "../../../src/music-logic/advisor.ts";
import * as logic from "../../../src/music-logic/model.ts";
import { silentTracks } from "../../../src/music-logic/model.ts";
import { epochAt, newEpoch } from "../../../src/music-logic/session/playback.ts";
import { list } from "../../../src/audio/wwise.ts";

const session = (o = {}) => ({ base: 2, clock: () => 3, epochs: 4, timeline: { time: 1000 }, ...o });

test("epochAt numbers an epoch and puts `from` on playback `lead` from now", () => {
  const s = session();
  assert.deepEqual(epochAt(s, 500, 100), { n: 5, from: 500, offset: RATE + 100 - 500 });
  assert.equal(s.epochs, 5);
  assert.deepEqual(Object.keys(epochAt(s, 0, MARGIN)), ["n", "from", "offset"], "no lead of its own");
});

test("newEpoch is epochAt on the timeline's time, with its lead and extras", () => {
  const s = session();
  const e = newEpoch(s, 200, { skip: new Set(["v"]) });
  assert.deepEqual(Object.keys(e), ["n", "from", "offset", "lead", "skip"]);
  assert.deepEqual([e.n, e.from, e.offset, e.lead], [5, 1000, RATE + 200 - 1000, 200]);
  assert.deepEqual(newEpoch(session()), { n: 5, from: 1000, offset: RATE + MARGIN - 1000, lead: MARGIN });
});

test("silentTracks: only clips with audio that is not marked silent sound", () => {
  const media = { a: { silent: false }, s: { silent: true } };
  const clips = (...ids) => ({ clips: ids.map((sourceID) => ({ sourceID })) });
  const table = [
    [[], true],
    [[clips()], true],
    [[clips(0)], true],
    [[clips("missing")], true],
    [[clips("s")], true],
    [[clips(0, "s", "missing")], true],
    [[clips("a")], false],
    [[clips(0), clips("s", "a")], false],
  ];
  for (const [tracks, silent] of table) assert.equal(silentTracks(tracks, media), silent, JSON.stringify(tracks));
  assert.throws(() => silentTracks(undefined, media), TypeError, "tracks are required");
});

test("the catalog and logicOnly agree with silentTracks", () => {
  const media = { a: {}, s: { silent: true } };
  const segments = new Map([
    ["loud", { tracks: [{ clips: [{ sourceID: "a" }] }] }],
    ["quiet", { tracks: [{ clips: [{ sourceID: "s" }, { sourceID: 0 }] }] }],
    ["bare", {}],
  ]);
  const nodes = {
    p1: { type: logic.PLAYLIST, children: ["quiet"] },
    p2: { type: logic.PLAYLIST, children: ["quiet", "loud"] },
    bare: { type: logic.SEGMENT },
  };
  const c = new Catalog({ nodes, segments, media });
  assert.equal(c.silent("loud"), false);
  assert.equal(c.silent("quiet"), true);
  assert.equal(c.silent("bare"), true, "the catalog takes a segment without tracks as silent");
  assert.equal(c.silent("nowhere"), true);
  assert.equal(logicOnly("p1", nodes, segments, media), true);
  assert.equal(logicOnly("p2", nodes, segments, media), false);
  assert.throws(() => logicOnly("bare", nodes, segments, media), TypeError, "logicOnly expects tracks");
});

test("the catalog re-exports the container types and list from the layers below", () => {
  assert.equal(catalog.PLAYLIST, "CAkMusicRanSeqCntr");
  assert.equal(catalog.SEGMENT, "CAkMusicSegment");
  assert.equal(catalog.PLAYLIST, logic.PLAYLIST);
  assert.equal(catalog.SEGMENT, logic.SEGMENT);
  assert.equal(catalog.MUSIC, logic.MUSIC);
  assert.deepEqual([...catalog.MUSIC], ["CAkMusicSwitchCntr", "CAkMusicRanSeqCntr", "CAkMusicSegment"]);
  assert.equal(catalog.list, list);
});
