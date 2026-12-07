// The playback clock and what the host is told (music-session-playback.js),
// on a plain stand-in for the session. The run loop itself (run, exitPlan,
// finish, stopIfIdle) is private and reached only through tick() once the
// first audio is ready; that part is left to the whole-session tests.
import test from "node:test";
import assert from "node:assert/strict";
import { MARGIN, RATE } from "../public/music-engine.js";
import { Schedule } from "../public/music-session-schedule.js";
import { clock, feedHost, leave, newEpoch, restart, tick, unfinish } from "../public/music-session-playback.js";

const voice = (id, start, stopAt, o = {}) => ({
  id,
  segment: "seg-" + id,
  origin: start,
  start,
  offset: 0,
  entryAt: start,
  exitAt: stopAt,
  stopAt,
  endAt: stopAt,
  fadeOutAt: null,
  points: [[start, 1, true]],
  committed: true,
  ...o,
});

function stub(o = {}) {
  const calls = [];
  const engine = { list: [], sync: { groups: { G: "A" }, parameters: {} } };
  engine.voices = () => engine.list;
  engine.gameSync = () => engine.sync;
  const s = {
    calls,
    engine,
    now: 10,
    base: 8,
    epochs: 0,
    phase: "paused",
    floor: 0,
    ringing: [],
    finishing: null,
    finished: null,
    applied: null,
    told: null,
    memo: {},
    entries: [],
    schedule: new Schedule(),
    timeline: {
      time: 1000,
      applied: 0,
      length: 2,
      engine,
      preview: (extra, options) => {
        calls.push(["preview", extra, options]);
        return { voices: [] };
      },
    },
    host: {
      halt: () => calls.push("halt"),
      want: (v) => calls.push(["want", v.map((x) => x.id)]),
      ready: (v) => !s.notReady?.has(v.id),
      sync: (v, p) => calls.push(["sync", v.map((x) => x.id), p]),
      gameSync: (sync, options) => calls.push(["gameSync", sync, options]),
      prewarm: (items) => calls.push(["prewarm", items]),
    },
    clock() {
      return this.now;
    },
    at: () => ({ index: -1, seconds: 0 }),
    safely: (fn) => fn(),
    ...o,
  };
  return s;
}

test("clock: the host's time in samples since the session's base", () => {
  const s = stub();
  assert.equal(clock(s), 2 * RATE);
  assert.equal(clock(s, 8.5), RATE / 2);
  assert.equal(clock(s, 8 + 1 / 3), Math.round(RATE / 3), "rounded to the sample");
  assert.equal(clock(s, 7), -RATE, "before the base");
});

test("newEpoch maps the timeline's time onto playback, a lead from now", () => {
  const s = stub();
  const e = newEpoch(s);
  assert.deepEqual(e, { n: 1, from: 1000, offset: 2 * RATE + MARGIN - 1000, lead: MARGIN });
  assert.equal(s.epochs, 1);
  const f = newEpoch(s, 0, { skip: new Set(["v1"]) });
  assert.deepEqual([f.n, f.offset, f.lead, [...f.skip]], [2, 2 * RATE - 1000, 0, ["v1"]]);
  assert.equal(s.epoch, undefined, "newEpoch does not install it");
});

test("restart installs a new epoch and waits for the first audio", () => {
  const s = stub();
  restart(s, 100, { skip: new Set() });
  assert.deepEqual([s.epoch.n, s.epoch.lead, s.stalled], [1, 100, true]);
  assert.deepEqual(s.calls, [], "not playing: the tick does nothing");
});

test("tick does nothing unless playing with a log", () => {
  let ran = 0;
  for (const o of [{ phase: "paused" }, { phase: "stopped" }, { phase: "setup" }, { phase: "playing", timeline: null }]) {
    const s = stub({ ...o, safely: () => ran++ });
    tick(s);
  }
  assert.equal(ran, 0);
});

test("a stalled tick holds simulation time until the first audio is ready", () => {
  const s = stub({ phase: "playing", stalled: true, notReady: new Set(["1:v1"]) });
  s.engine.list = [voice("v1", 1000, 50000), voice("v2", 1000 + 3 * RATE, 900000)];
  s.epoch = { n: 1, from: 1000, offset: 0, lead: MARGIN };
  tick(s, 9);
  assert.equal(s.p, RATE, "the clock at the tick");
  assert.equal(s.epoch.offset, RATE + MARGIN - 1000, "the start moves on with the clock");
  assert.equal(s.stalled, true);
  assert.deepEqual(s.calls, [["want", ["1:v1"]]], "only what starts within a lead is wanted");
  // Still not ready a second later: the start moves again.
  tick(s, 10);
  assert.equal(s.epoch.offset, 2 * RATE + MARGIN - 1000);
});

test("leave drops what was sounding and the listener's held change", () => {
  const s = stub({ ringing: [1], finishing: {}, finished: {}, applied: {}, told: "x" });
  s.schedule = new Schedule([{ kind: "keep", at: 5, command: {} }]);
  s.schedule.hold({ kind: "pick", at: 3, entry: 0, option: "o", command: {} });
  leave(s);
  assert.deepEqual(s.calls, ["halt"]);
  assert.deepEqual([s.ringing, s.finishing, s.finished, s.applied, s.told], [[], null, null, null, null]);
  assert.deepEqual(s.schedule.changes.map((c) => c.kind), ["keep"]);
});

test("unfinish before the exit cue just goes on", () => {
  const s = stub();
  s.finishing = { voice: "v1", exitAt: 2000, endAt: 3000 };
  s.epoch = { n: 1, from: 0, offset: 0 };
  unfinish(s);
  assert.equal(s.finishing, null);
  assert.deepEqual(s.ringing, []);
  assert.equal(s.epoch.n, 1);
});

test("unfinish after the exit cue lets the piece played out ring on, in a new epoch that skips it", () => {
  const s = stub();
  s.timeline.time = 2500;
  s.finishing = { voice: "v1", exitAt: 2000, endAt: 3000 };
  s.epoch = { n: 4, from: 0, offset: 100 };
  s.epochs = 4;
  s.engine.list = [voice("v1", 500, 2000, { endAt: 3000 }), voice("v2", 1500, 4000, { entryAt: 2000 })];
  unfinish(s);
  assert.equal(s.finishing, null);
  assert.deepEqual(s.ringing.map((r) => [r.id, r.stopAt]), [["4:v1", 3100]], "played to its end; what entered at the exit is left out");
  assert.equal(s.epoch.n, 5);
  assert.deepEqual([...s.epoch.skip], ["v1"]);
  assert.equal(s.epoch.from, 2500);
});

test("feedHost tells the host what plays, the game sync once, and what to load", () => {
  const s = stub({ phase: "playing" });
  s.epoch = { n: 2, from: 0, offset: 100 };
  s.engine.list = [voice("v1", 0, 5000), voice("quiet", 0, 5000, { silent: true })];
  s.ringing = [voice("old", 0, 50), voice("ringing", 0, 10 * RATE)];
  feedHost(s, 1000);
  const [sync, game, preview, want] = s.calls;
  assert.deepEqual(sync, ["sync", ["ringing", "2:v1"], 1000], "ringing voices still sounding, then this epoch's");
  assert.deepEqual(s.ringing.map((r) => r.id), ["ringing"]);
  assert.deepEqual(game, ["gameSync", s.engine.sync, { immediate: true }], "the first time, at once");
  assert.deepEqual(preview, ["preview", [], { until: 1000 + 2 * RATE }], "two seconds ahead");
  assert.deepEqual(want, ["want", []]);
  assert.equal(s.calls.length, 4, "no entry playing: nothing to prewarm");
  s.calls.length = 0;
  feedHost(s, 2000);
  assert.deepEqual(s.calls.map((c) => c[0]), ["sync"], "the same sync and lookahead are not sent again");
  s.engine.sync = { groups: { G: "B" }, parameters: {} };
  feedHost(s, 3000);
  assert.deepEqual(s.calls.at(-1), ["gameSync", s.engine.sync, { immediate: false }], "a change glides in as the host does it");
});

test("feedHost moves glides onto the host's clock and sends them again in a new epoch", () => {
  const s = stub({ phase: "playing" });
  s.epoch = { n: 2, from: 0, offset: 100 };
  s.engine.sync = { groups: {}, parameters: { p: 1 }, glides: { p: { start: 10, end: 20, from: 0, to: 1 } } };
  feedHost(s, 0);
  const game = () => s.calls.filter((c) => c[0] === "gameSync");
  assert.deepEqual(game()[0][1].glides.p, { start: 110, end: 120, from: 0, to: 1 });
  feedHost(s, 0);
  assert.equal(game().length, 1);
  s.epoch = { n: 3, from: 0, offset: 200 };
  feedHost(s, 0);
  assert.equal(game().length, 2);
  assert.deepEqual(game()[1][1].glides.p, { start: 210, end: 220, from: 0, to: 1 });
});

test("feedHost looks ahead with the scheduled changes, never past a Finish", () => {
  const s = stub({ phase: "playing" });
  s.epoch = { n: 1, from: 0, offset: 0 };
  s.schedule = new Schedule([{ kind: "keep", at: 1500, command: { type: "setGameSync", groups: { H: "X" }, by: "keep" } }]);
  s.finishing = { voice: "v9", exitAt: 1800, endAt: 2000 };
  feedHost(s, 0);
  const preview = s.calls.find((c) => c[0] === "preview");
  assert.deepEqual(preview, ["preview", [{ type: "setGameSync", groups: { H: "X" }, by: "keep", at: 1500 }], { until: 1800 }]);
  s.calls.length = 0;
  s.timeline.time = 1800;
  s.timeline.length = 3;
  feedHost(s, 0);
  assert.ok(!s.calls.some((c) => c[0] === "preview"), "at the Finish's exit there is nothing ahead to preview");
  assert.deepEqual(s.calls.find((c) => c[0] === "want"), ["want", []]);
});

test("feedHost prewarms the first pieces of the ways on, a held pick first, once per state", () => {
  const s = stub({ phase: "playing", musicRoot: "MUSIC", at: () => ({ index: 0, seconds: 0 }) });
  s.epoch = { n: 1, from: 0, offset: 0 };
  const choice = (id, groups) => [id, { id, changes: Object.entries(groups) }];
  s.entries = [{ id: "e0", index: 0, shortlist: [{ id: "G=B" }, { id: "G=C" }, { id: "gone" }], choices: new Map([choice("G=B", { G: "B" }), choice("G=C", { G: "C" })]) }];
  s.schedule.hold({ kind: "pick", at: 5000, heard: 6000, entry: 0, option: "G=C", command: {} });
  const leads = { B: ["b", "same"], C: ["c", "quiet", "same"] };
  s.engine.preview = ([command], options) => {
    s.calls.push(["engine.preview", command.groups.G, options]);
    const ids = leads[command.groups.G];
    return {
      notes: [{ kind: "transitionPlanned", root: "MUSIC", voices: ids }, { kind: "transitionPlanned", root: "CTRL", voices: ["ctrl"] }],
      voices: [
        { id: "b", segment: "b1", takes: null },
        { id: "c", segment: "c1", takes: { t: 1 } },
        { id: "quiet", segment: "cl", silent: true },
        { id: "same", segment: "d1", takes: null },
        { id: "ctrl", segment: "ch1" },
      ],
    };
  };
  feedHost(s, 0);
  assert.deepEqual(s.calls.filter((c) => c[0] === "engine.preview").map((c) => [c[1], c[2]]), [["C", { until: 1001 }], ["B", { until: 1001 }]], "the held pick first; an id without a choice is passed over");
  assert.deepEqual(s.calls.at(-1), ["prewarm", [{ segment: "c1", takes: { t: 1 } }, { segment: "d1", takes: null }, { segment: "b1", takes: null }]], "silent and repeated pieces left out");
  s.calls.length = 0;
  feedHost(s, 0);
  assert.ok(!s.calls.some((c) => c[0] === "prewarm"), "the same entry, log, pick and sync: not again");
});
