import test from "node:test";
import assert from "node:assert/strict";
import { Catalog } from "../../../src/music-logic/engine/catalog.ts";
import { Builder } from "../../../src/music-logic/pathbuilder/expand.ts";
import { links } from "../../../src/music-logic/pathbuilder/links.ts";
import { startingPoints } from "../../../src/music-logic/pathbuilder/entries.ts";
import { families } from "../../../src/music-logic/pathbuilder/families.ts";
import { layout } from "../../../src/ui/live/MusicLogic/Pathbuilder/model.ts";
import { playlistFollowers } from "../../../src/music-logic/pathbuilder/followers.ts";
import { sw, rule, setState } from "../../helpers/music-fixtures.js";

const root = 10,
  group = 8,
  ids = [11, 12, 13, 14, 15, 16];
function fixture() {
  const rules = [
    rule(-1, "ExitMarker"),
    { ...rule(12, "ExitMarker"), srcID: 11 },
    { ...rule(13, "ExitMarker"), AkMusicTransitionObject: { segmentID: 19 } },
  ];
  const nodes = {
    [root]: sw([[group, "State"]], [...ids.map((id) => [id, id]), [90, 11], [91, 11]], rules),
    50: { type: "CAkEvent", actions: [51] },
    51: setState(group, 14),
  };
  const segments = new Map();
  for (const id of ids) {
    nodes[id] = { type: "CAkMusicSegment", parent: [root] };
    const clips = [{ sourceID: 1, trackID: 0 }];
    if (id === 11) clips.push({ sourceID: 0, eventID: 50, fPlayAt: 100 });
    segments.set(id, { id, durationMs: 2000, tracks: [{ id: id + 100, clips }] });
  }
  const catalog = new Catalog({ nodes, segments, media: { 1: { audio: "a" } } });
  return {
    catalog,
    nodes,
    segments,
    musicRoot: root,
    settings: {},
    baseline: { groups: { [group]: 11 }, parameters: {} },
    trackName: (_, id) => "Song " + id,
  };
}
const rootPiece = { target: 11, segment: 11, sync: { groups: { [group]: 11 }, parameters: {} } };
async function build(builder, depth, every) {
  let graph;
  await builder.build(rootPiece, depth, every, new AbortController().signal, (g) => (graph = g));
  return graph;
}
test("explicit pairs, bridges and events are composed while defaults need Every way on", async () => {
  const s = fixture(),
    out = links(s, rootPiece);
  assert.deepEqual(
    out
      .filter((l) => l.kind === "written")
      .map((l) => l.segment)
      .sort(),
    [12, 13],
  );
  assert.deepEqual(
    out.filter((l) => l.kind === "event").map((l) => l.segment),
    [14],
  );
  const builder = new Builder(s);
  const composed = await build(builder, 1, false),
    all = await build(builder, 1, true);
  assert.ok(!composed.boxes.has(15) && all.boxes.has(15));
  assert.equal(composed.boxes.get(14).sync.groups[group], 14);
  assert.equal(composed.boxes.get(12).depth, 1);
  const chain = families(s).get(root);
  assert.ok(!chain.starts.includes(12) && !chain.starts.includes(14));
});
test("entry points list all input aliases and suppress duplicate three-step paths", async () => {
  const s = fixture();
  // Remove the bridge from every source. The two isolated pieces now lead nowhere.
  s.nodes[root].pRules.AkMusicTransitionRule.pop();
  const rows = await startingPoints(new Builder(s), new AbortController().signal);
  const first = rows.find((row) => row.segment === 11);
  assert.ok(first && !first.singleton);
  assert.match(first.aliases.join(), /Value 90/);
  assert.match(first.aliases.join(), /Value 91/);
  const single = rows.find((r) => r.singleton);
  assert.ok(single.alternatives.length >= 1);
});
test("followers pass through rests and keep their duration", () => {
  const leaf = (id) => ({ SegmentID: id, Loop: 1 });
  const table = playlistFollowers(
    {
      SegmentID: 0,
      Loop: 1,
      eRSType: { label: "ContinuousSequence" },
      pPlayList: { AkMusicRanSeqPlaylistItem: [leaf(1), leaf(2), leaf(3), leaf(4)] },
    },
    (id) => (id === 2 || id === 3 ? 24000 : null),
  );
  assert.deepEqual([...table.get(1)], [[4, 48000]]);
});
test("the box budget keeps nearest pieces and layout is stable and non-overlapping", async () => {
  const builder = new Builder(fixture());
  builder.scheduled = async (piece) =>
    piece.segment !== 11
      ? []
      : Array.from({ length: 200 }, (_, n) => ({
          from: 11,
          target: n % 3,
          segment: n + 20,
          sync: piece.sync,
          cost: 0,
          kind: "plays",
        }));
  const graph = await build(builder, 4, false);
  assert.equal(graph.boxes.size, 150);
  assert.equal(graph.boxes.get(11).hidden, 51);
  const result = layout(graph);
  assert.deepEqual(result, layout(graph));
  const coords = new Set();
  for (const [id, p] of result.positions) {
    assert.equal(p.x, 24 + graph.boxes.get(id).depth * 304);
    coords.add(p.x + "," + p.y);
  }
  assert.equal(coords.size, graph.boxes.size);
  const targetOrder = [...graph.boxes.values()]
    .filter((b) => b.depth === 1)
    .sort((a, b) => result.row.get(a.segment) - result.row.get(b.segment))
    .map((b) => b.target);
  assert.equal(targetOrder.filter((t, i) => i === 0 || t !== targetOrder[i - 1]).length, 3);
});
