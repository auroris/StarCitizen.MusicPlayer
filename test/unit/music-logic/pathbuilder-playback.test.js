import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { gunzipSync } from "node:zlib";
import { MusicSession } from "../../../src/music-logic/session/session.ts";
import { FakeHost } from "../../helpers/music-session-host.js";
import { switchPathNames } from "../../../src/catalog/library.ts";
import { Builder } from "../../../src/music-logic/pathbuilder/expand.ts";
import { impliedSync } from "../../../src/music-logic/advisor.ts";
import { setRoute } from "../../../src/music-logic/session/route.ts";
import { createAutosave } from "../../../src/state/live-autosave.ts";

const snapshot = new URL("../../../snapshots/PTU-5.0.204.23110.json.gz", import.meta.url);
const data = JSON.parse(gunzipSync(fs.readFileSync(snapshot))).catalog;
function session() {
  const names = switchPathNames(data.objects, data.gameSync.names);
  return new MusicSession({
    host: new FakeHost(),
    nodes: data.objects,
    settings: data.gameSync,
    media: data.media,
    segments: new Map(data.segments.map((s) => [s.id, s])),
    events: data.events,
    label: (id) => names(id).join(" · "),
    random: () => 0,
  });
}
async function begin(target) {
  const s = session(),
    segment = [...s.catalog.openings(target).keys()][0],
    sync = impliedSync(segment, s.nodes, s.baseline, s.settings);
  await s.begin({ ...s.libraryStart(segment, sync), sync });
  assert.equal(s.entries[s.at().index].segmentId, segment);
  return { s, root: { target, segment, sync }, builder: new Builder(s) };
}
function playRoute(s) {
  for (let tick = 1; tick < 8000 && s.route; tick++) {
    s.host.t = tick / 10;
    s.tick();
  }
  assert.equal(s.routeStatus, "Route complete.");
}
const hop = ({ segment, target, kind }) => ({ segment, target, kind });

test("Arrive holds each live choice through Power Relays, Infiltrate and Escort", async () => {
  const { s, root, builder } = await begin(645937348);
  const route = [];
  let piece = root;
  for (const stage of ["Power Relays", "Infiltrate", "Escort"]) {
    piece = builder
      .outgoing(piece, route.length ? undefined : s.entries[0])
      .find((e) => e.kind === "written" && e.label.includes(stage));
    assert.ok(piece, stage);
    route.push(hop(piece));
  }
  setRoute(s, route);
  const first = s.schedule.held;
  assert.ok(first.at > s.timeline.time);
  setRoute(s, route.slice(0, 2));
  s.undo();
  assert.deepEqual(s.route.hops, route);
  s.redo();
  assert.deepEqual(s.route.hops, route.slice(0, 2));
  s.undo();
  const map = new Map(),
    storage = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    };
  const save = createAutosave(storage, "ptu"),
    restored = session();
  save.save(s);
  assert.equal(save.restore(restored), true);
  assert.deepEqual(restored.route, s.route);
  restored.seek(0, 0);
  assert.equal(restored.route, null);
  await s.playPause();
  if (s.phase !== "playing") await s.playPause();
  playRoute(s);
  const picks = s.timeline.commands.filter((c) => c.by === "pick");
  assert.equal(picks.length, 3);
  assert.equal(picks[0].at, first.at);
  assert.equal(s.entries.at(-1).segmentId, route.at(-1).segment);
});
test("a chosen Levski loop draw survives export and replay", async () => {
  const { s, root, builder } = await begin(295482975);
  let piece = root;
  const route = [];
  for (const count of [1, 1, 5, 2]) {
    const options = builder.outgoing(piece).filter((e) => e.kind === "plays" && e.segment !== piece.segment);
    assert.equal(options.length, count);
    piece = options.at(-1);
    route.push(hop(piece));
  }
  setRoute(s, route);
  playRoute(s);
  assert.ok(s.timeline.commands.some((c) => c.playlistPick?.forced));
  const songs = [root.segment, ...route.map((h) => h.segment)];
  assert.deepEqual(
    s.entries.map((e) => e.segmentId),
    songs,
  );
  s.loadLog(s.saveLog());
  assert.deepEqual(
    s.entries.map((e) => e.segmentId),
    songs,
  );
});

test("a playlist pick after commitment leaves the queued piece intact and reports why", async () => {
  const { s } = await begin(295482975);
  const engine = s.timeline.engine.fork(),
    lane = engine.lane(s.musicRoot);
  const queued = engine.voice(lane.next);
  engine.advance(queued.start + 1);
  assert.equal(engine.voice(lane.next).committed, true);
  const before = structuredClone(lane.cursor);
  engine.command({
    type: "setGameSync",
    playlistPick: {
      root: s.musicRoot,
      target: lane.target,
      segment: 815915996,
      probe: 815915996,
      draws: [],
      jumpDraws: [],
      forced: { 0: 0.5 },
    },
  });
  assert.ok(engine.take().some((n) => n.kind === "playlistPickLate"));
  assert.deepEqual(lane.cursor, before);
  assert.equal(engine.voice(lane.next).segment, queued.segment);
});

test("a manual input or Where next pick takes over from the route", async () => {
  const { s, root, builder } = await begin(645937348);
  const dest = builder.outgoing(root, s.entries[0]).find((e) => e.kind === "written");
  setRoute(s, [hop(dest)]);
  const choice = s.entries[0].choices.get(s.route.held);
  s.setCondition(choice.group, choice.value);
  assert.equal(s.route, null);
  s.undo();
  assert.ok(s.route);
  s.choose(0, "continue");
  assert.equal(s.route, null);
  assert.equal(s.schedule.held, null);
});
