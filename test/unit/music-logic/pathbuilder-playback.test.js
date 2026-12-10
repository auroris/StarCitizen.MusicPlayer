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
function session(catalog = data) {
  const names = switchPathNames(catalog.objects, catalog.gameSync.names);
  return new MusicSession({
    host: new FakeHost(),
    nodes: catalog.objects,
    settings: catalog.gameSync,
    media: catalog.media,
    segments: new Map(catalog.segments.map((s) => [s.id, s])),
    events: catalog.events,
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

test("Collector reward cannot route to the asteroid base via a mission-state pick", async () => {
  const live = new URL("../../../snapshots/LIVE-4.10.201.48085.json.gz", import.meta.url);
  const s = session(JSON.parse(gunzipSync(fs.readFileSync(live))).catalog);
  const segment = 711510828;
  const sync = impliedSync(segment, s.nodes, s.baseline, s.settings);
  await s.begin({ ...s.libraryStart(segment, sync), sync });
  const entry = s.entries[s.at().index];
  assert.equal(entry.segmentId, segment);
  const choice = entry.choices.get("1912571033=71508001");
  assert.ok(choice, "Where next still offers the mission-state change");
  const builder = new Builder(s);
  for (const every of [false, true]) {
    await builder.build({ segment, target: entry.target, sync }, 4, every, new AbortController().signal, graph => {
      assert.ok(!graph.edges.some(l => l.from === segment && l.segment === 456915848));
    }, entry);
  }
  setRoute(s, [{ segment: 456915848, target: choice.target, kind: "written" }]);
  assert.equal(s.route, null);
});
test("TSG Arrive plays the selected local combat transition without another pick", async () => {
  const { s, root, builder } = await begin(645937348);
  let graph;
  await builder.build(root, 1, false, new AbortController().signal, g => graph = g, s.entries[0]);
  const combat = graph.edges.find(l => l.label === "Combat Intensity: Combat 1");
  assert.equal(combat?.kind, "written");
  assert.ok(!graph.edges.some(l => l.label?.includes("Power Relays")));
  setRoute(s, [hop(combat)]);
  assert.ok(s.schedule.held);
  playRoute(s);
  assert.equal(s.entries.at(-1).segmentId, combat.segment);
});
test("starting an unreachable catalog song replaces the log and replays on that song", async () => {
  const { s } = await begin(645937348);
  const segment = 57323100;
  const sync = impliedSync(segment, s.nodes, s.baseline, s.settings);
  assert.equal(s.libraryStart(segment, sync), null);
  await s.beginPiece({ target: segment, segment, sync });
  assert.equal(s.phase, "playing");
  assert.deepEqual(s.entries.map(e => e.segmentId), [segment]);
  s.loadLog(s.saveLog());
  assert.deepEqual(s.entries.map(e => e.segmentId), [segment]);
});
test("a chosen Levski loop draw survives undo, autosave, export and replay", async () => {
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
  setRoute(s, route.slice(0, 2));
  s.undo();
  assert.deepEqual(s.route.hops, route);
  s.redo();
  assert.deepEqual(s.route.hops, route.slice(0, 2));
  s.undo();
  const map = new Map();
  const save = createAutosave({
    getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k),
  }, "ptu");
  save.save(s);
  const restored = session();
  assert.ok(save.restore(restored));
  assert.deepEqual(restored.route, s.route);
  if (s.phase !== "playing") await s.playPause();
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
  const { s, root, builder } = await begin(295482975);
  const dest = builder.outgoing(root).find(e => e.segment !== root.segment);
  setRoute(s, [hop(dest)]);
  assert.ok(s.route);
  const choice = [...s.entries[0].choices.values()][0];
  s.setCondition(choice.group, choice.value);
  assert.equal(s.route, null);
  s.undo();
  assert.ok(s.route);
  s.choose(0, "continue");
  assert.equal(s.route, null);
  assert.equal(s.schedule.held, null);
  // Clearing an already-empty route is a no-op and preserves redo history.
  s.undo();
  assert.ok(s.route);
  setRoute(s, []);
  s.undo();
  assert.ok(s.route);
  setRoute(s, []);
  const redos = s.redos.length;
  setRoute(s, []);
  assert.equal(s.redos.length, redos);
});
