import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { gunzipSync } from "node:zlib";
import { Catalog, keyed } from "../../../src/music-logic/engine/catalog.ts";
import { PLAYLIST, createPlaylist } from "../../../src/music-logic/model.ts";
import { describeFamily } from "../../../src/music-logic/pathbuilder/families.ts";
import { findPath } from "../../../src/music-logic/pathbuilder/path.ts";

test("a family starts before its inner cycle, and a pure cycle has no start", () => {
  const ring = new Map([
    [2, new Set([3])],
    [3, new Set([2])],
  ]);
  assert.deepEqual(describeFamily(10, ring).starts, []);
  ring.set(1, new Set([2]));
  assert.deepEqual(describeFamily(10, ring).starts, [1]);
  assert.deepEqual(describeFamily(10, ring).loops[0].sort(), [2, 3]);
});

const snapshots = new URL("../../../snapshots/", import.meta.url);
for (const file of fs.readdirSync(snapshots).filter((f) => f.endsWith(".gz"))) {
  test("playlist followers cover sampled audible adjacencies in " + file, () => {
    const { catalog: data } = JSON.parse(gunzipSync(fs.readFileSync(new URL(file, snapshots))));
    const nodes = data.objects,
      segments = new Map(data.segments.map((s) => [s.id, s]));
    const catalog = new Catalog({ nodes, segments, media: data.media });
    for (const [key, node] of Object.entries(nodes)) {
      if (node.type !== PLAYLIST) continue;
      const target = Number(key),
        table = catalog.followers(target);
      for (let seed = 0; seed < 40; seed++) {
        const it = createPlaylist(target, nodes, keyed(seed, key));
        let previous;
        for (let draw = 0; draw < 60; draw++) {
          const next = it.next();
          if (next == null) break;
          if (catalog.silent(next)) continue;
          if (previous != null) assert.ok(table.get(previous)?.has(next), target + ": " + previous + " to " + next);
          previous = next;
        }
      }
    }
  });
}

test("path ties prefer visible boxes, fewer inputs, later anchors, then higher rows", () => {
  const edge = (from, segment, cost = 0) => ({ from, segment, cost });
  const edges = [edge(1, 3), edge(1, 4), edge(2, 5), edge(3, 6), edge(4, 6), edge(5, 6)];
  const ids = [1, 2, 3, 4, 5, 6],
    boxes = new Map(ids.map((i) => [i, {}]));
  const path = (visible, anchors = [1, 2]) =>
    findPath(
      { boxes, edges },
      anchors,
      6,
      new Set(visible),
      new Map([
        [3, 2],
        [4, 1],
        [5, 3],
      ]),
    ).links[0].segment;
  assert.equal(path(ids), 5);
  assert.equal(path([3, 4, 6]), 4);
  edges[1].cost = 1;
  assert.equal(path([3, 4, 6]), 3);
  edges.push(edge(1, 6, 10));
  assert.equal(path(ids), 6);
});
