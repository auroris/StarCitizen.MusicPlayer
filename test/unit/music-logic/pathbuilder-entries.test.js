import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { gunzipSync } from "node:zlib";
import { MusicSession } from "../../../src/music-logic/session/session.ts";
import { FakeHost } from "../../helpers/music-session-host.js";
import { Builder } from "../../../src/music-logic/pathbuilder/expand.ts";
import { startingPoints } from "../../../src/music-logic/pathbuilder/entries.ts";

const snapshots = new URL("../../../snapshots/", import.meta.url);
const all = fs.readdirSync(snapshots).filter((f) => f.endsWith(".gz")).sort();
// Check the newest snapshot on regular test runs; set SC_ALL_SNAPSHOTS=1 to sweep every snapshot.
const files = process.env.SC_ALL_SNAPSHOTS ? all : all.slice(-1);
for (const file of files) {
  test("starting points have distinct three-step paths and no outside predecessor in " + file, async () => {
    const { catalog: d } = JSON.parse(gunzipSync(fs.readFileSync(new URL(file, snapshots))));
    const session = new MusicSession({
      host: new FakeHost(),
      nodes: d.objects,
      segments: new Map(d.segments.map((s) => [s.id, s])),
      media: d.media,
      settings: d.gameSync,
      events: d.events,
    });
    const builder = new Builder(session),
      edges = new Map(),
      incoming = new Map();
    const scheduled = builder.scheduled.bind(builder);
    builder.scheduled = async (...args) => {
      const links = await scheduled(...args);
      for (const l of links.filter((e) => e.kind !== "other")) {
        if (!edges.has(l.from)) edges.set(l.from, new Set());
        if (!incoming.has(l.segment)) incoming.set(l.segment, new Set());
        edges.get(l.from).add(l.segment);
        incoming.get(l.segment).add(l.from);
      }
      return links;
    };
    function reachable(id, depth) {
      const seen = new Set([id]);
      let level = [id];
      for (let d = 0; d < depth && level.length; d++) {
        const next = [];
        for (const from of level)
          for (const to of edges.get(from) ?? [])
            if (!seen.has(to)) {
              seen.add(to);
              next.push(to);
            }
        level = next;
      }
      return seen;
    }
    const rows = await startingPoints(builder, new AbortController().signal);
    assert.ok(rows.length > 1);
    const signatures = new Set();
    for (const row of rows) {
      const path = reachable(row.segment, 3);
      path.delete(row.segment);
      const signature = JSON.stringify([...path].sort((a, b) => a - b));
      if (row.singleton) continue;
      assert.ok(!signatures.has(signature));
      signatures.add(signature);
      for (const entry of [row, ...row.alternatives]) {
        const downstream = reachable(entry.segment, Infinity);
        for (const predecessor of incoming.get(entry.segment) ?? []) assert.ok(downstream.has(predecessor));
      }
    }
  });
}
