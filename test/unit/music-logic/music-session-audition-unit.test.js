// Auditions (music-session-audition.js): the tick and the end on a plain
// stand-in for the session, and the plan read off a real session's log.
import test from "node:test";
import assert from "node:assert/strict";
import { MARGIN, RATE } from "../../../src/music-logic/engine/engine.ts";
import { auditionPlan, endAudition, startAudition, tickAudition } from "../../../src/music-logic/session/audition.ts";
import { setup } from "../../helpers/music-session-setup.js";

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
  points: [[start, 1, true]],
  committed: true,
  ...o,
});

function stub(o = {}) {
  const calls = [];
  const s = {
    calls,
    now: 0,
    base: 0,
    epochs: 0,
    phase: "paused",
    awaiting: null,
    transportGen: 0,
    active: true,
    trial: null,
    timeline: { time: 1000 },
    host: {
      halt: () => calls.push("halt"),
      suspend: async () => calls.push("suspend"),
      resume: async () => calls.push("resume"),
      activate: async () => calls.push("activate"),
      want: (v) => calls.push(["want", v.map((x) => x.id)]),
      ready: (v) => !s.notReady?.has(v.id),
      sync: (v, p) => calls.push(["sync", v.map((x) => [x.id, x.stopAt, x.points]), p]),
      gameSync: (sync, options) => calls.push(["gameSync", sync, options]),
    },
    clock() {
      return this.now;
    },
    safely: (fn) => fn(),
    entries: [],
    at: () => ({ index: -1, seconds: 0 }),
    ...o,
  };
  return s;
}
const trial = (o = {}) => ({
  activating: false,
  stalled: false,
  told: false,
  resume: false,
  from: 0,
  at: RATE,
  end: 4 * RATE,
  index: 0,
  id: "G=B",
  voices: [voice("a", 0, 10 * RATE), voice("b", 2 * RATE, 3 * RATE)],
  before: { groups: { G: "A" }, parameters: {} },
  after: { groups: { G: "B" }, parameters: {} },
  epoch: { n: 7, from: 0, offset: 100 },
  ...o,
});

test("endAudition with none playing does nothing", () => {
  const s = stub();
  endAudition(s);
  assert.deepEqual(s.calls, []);
});

test("endAudition puts a paused session back, suspended", () => {
  const s = stub({ trial: trial(), told: "x" });
  endAudition(s);
  assert.deepEqual([s.trial, s.told, s.phase], [null, null, "paused"]);
  assert.deepEqual(s.calls, ["halt", "suspend"]);
});

test("endAudition plays a session on that was playing, in a new epoch", () => {
  const s = stub({ trial: trial({ resume: true }), moved: true });
  endAudition(s);
  assert.equal(s.phase, "playing");
  assert.deepEqual(s.epoch, { n: 1, from: 1000, offset: MARGIN - 1000, lead: MARGIN });
  assert.deepEqual([s.stalled, s.moved], [true, false]);
  assert.deepEqual(s.calls, ["halt"]);
});

test("tickAudition: false with no audition, true while it activates", () => {
  assert.equal(tickAudition(stub()), false);
  const s = stub({ trial: trial({ activating: true }) });
  assert.equal(tickAudition(s), true);
  assert.deepEqual(s.calls, []);
});

test("a stalled audition waits for its first audio", () => {
  const s = stub({ trial: trial({ stalled: true }), notReady: new Set(["7:a"]) });
  assert.equal(tickAudition(s, 1), true);
  assert.equal(s.p, RATE);
  assert.equal(s.trial.epoch.offset, RATE + MARGIN, "it starts a margin from now");
  assert.deepEqual(s.calls, [["want", ["7:a", "7:b"]]]);
  assert.equal(s.trial.stalled, true);
  s.notReady.clear();
  s.calls.length = 0;
  tickAudition(s, 1);
  assert.equal(s.trial.stalled, false);
  assert.deepEqual(s.calls.map((c) => c[0]), ["want", "sync"]);
});

test("the audition's voices fade out where it ends", () => {
  const s = stub({ trial: trial() });
  tickAudition(s, 0);
  const [[, records, p]] = s.calls;
  const end = 4 * RATE + 100;
  assert.equal(p, 0);
  assert.deepEqual(records, [
    ["7:a", end, [[100, 1, true], [end - RATE / 2, 1, false], [end, 0, false]]],
    ["7:b", 3 * RATE + 100, [[2 * RATE + 100, 1, true]]],
  ]);
});

test("a voice starting after the end is left out; a short one fades from its start", () => {
  const s = stub({ trial: trial({ voices: [voice("late", 5 * RATE, 6 * RATE), voice("short", 4 * RATE - 1000, 5 * RATE)], epoch: { n: 1, from: 0, offset: 0 } }) });
  tickAudition(s, 0);
  const [[, records]] = s.calls;
  assert.deepEqual(records, [["1:short", 4 * RATE, [[4 * RATE - 1000, 1, false], [4 * RATE, 0, false]]]]);
});

test("the host hears the change when the audition reaches it, and the audition ends by itself", () => {
  const s = stub({ trial: trial() });
  tickAudition(s, 0.5);
  assert.ok(!s.calls.some((c) => c[0] === "gameSync"));
  tickAudition(s, (RATE + 100) / RATE);
  assert.deepEqual(s.calls.at(-1), ["gameSync", { groups: { G: "B" }, parameters: {} }, undefined], "gliding in, not at once");
  assert.equal(s.trial.told, true);
  const n = s.calls.length;
  tickAudition(s, 2);
  assert.equal(s.calls.filter((c) => c[0] === "gameSync").length, 1, "told once");
  assert.ok(s.calls.length > n);
  tickAudition(s, (4 * RATE + 100) / RATE);
  assert.equal(s.trial, null, "over at its end");
  assert.deepEqual(s.calls.slice(-2), ["halt", "suspend"]);
});

test("startAudition does nothing while a transport action is under way, or with nothing to audition", async () => {
  const busy = stub({ awaiting: "start", trial: trial() });
  await startAudition(busy, 0, "G=B");
  assert.ok(busy.trial, "the one playing goes on");
  const none = stub();
  await startAudition(none, 0, "G=B");
  assert.deepEqual([none.trial, none.calls, none.transportGen], [null, [], 0]);
});

test("asking again for the audition playing stops it", async () => {
  const s = stub({ trial: trial({ index: 2, id: "G=C" }) });
  await startAudition(s, 2, "G=C");
  assert.equal(s.trial, null);
  assert.deepEqual(s.calls, ["halt", "suspend"]);
});

// ── The plan, on a real session's log ─────────────────────────────────────
test("auditionPlan: nothing without a log or for an option that is not a way on", async () => {
  const { c, run } = await setup();
  run(1.5);
  assert.equal(auditionPlan(c, 0, "continue"), null);
  assert.equal(auditionPlan(c, 5, "G=B"), null);
  assert.equal(auditionPlan({ ...c, timeline: null, entries: c.entries }, 0, "G=B"), null);
});

test("auditionPlan: from shortly before the music moves to a few seconds into where it goes", async () => {
  const { c, run } = await setup();
  run(1.5);
  const now = c.timeline.time;
  const plan = auditionPlan(c, 0, "G=B");
  // B's rule waits for the next bar (3.05 s): two seconds of a1 before it, eight of b1 after.
  assert.equal(plan.at, now, "the change is made at the playhead");
  assert.equal(plan.from, Math.max(now, 146400 - 2 * RATE));
  assert.equal(plan.end, 146400 + 8 * RATE);
  assert.deepEqual(plan.before.groups.G, "A");
  assert.deepEqual(plan.after.groups.G, "B");
  assert.deepEqual([...new Set(plan.voices.map((v) => v.segment))].sort(), ["a1", "b1"]);
  assert.ok(plan.voices.every((v) => !v.silent && v.committed && v.stopAt > plan.from && v.start < plan.end));
  assert.equal(c.timeline.time, now, "the log does not move");
  assert.equal(c.sync.groups.G, "A");
});

test("auditionPlan held for the last point makes the change as late as it can", async () => {
  const { c, run } = await setup();
  run(1.5);
  const plan = auditionPlan(c, 0, "G=B", "last");
  assert.equal(plan.at, 386400, "timed so b1 comes in at a1's exit cue");
  assert.equal(plan.end, 434400 + 8 * RATE);
  assert.equal(plan.from, 434400 - 2 * RATE);
});

test("startAudition steps the session aside and plays the plan", async () => {
  const { c, host, run } = await setup();
  run(1.5);
  await c.audition(0, "G=B");
  assert.equal(c.phase, "paused", "the session steps aside");
  assert.deepEqual([c.trial.index, c.trial.id, c.trial.resume, c.trial.activating], [0, "G=B", true, false]);
  assert.equal(host.syncs.at(-1).groups.G, "A", "the host starts from the inputs before the change");
  assert.equal(c.trial.epoch.from, c.trial.from);
});

test("auditionPlan: the inputs after the change are taken as it is made, a slider still on its way", async () => {
  const { c, run } = await setup((w) => {
    w.settings.switchGroups = { G: { parameter: "p", points: [[0, "A"], [10, "B"]] } };
    w.settings.ramps = { p: { type: "SlewRate", up: 20, down: 20 } };
  });
  run(1.5);
  const plan = auditionPlan(c, 0, "G=B");
  assert.equal(plan.after.parameters.p, 10);
  // 0 → 10 at 20/s: half a second, well within the audition.
  assert.deepEqual(plan.after.glides?.p, { from: 0, to: 10, start: plan.at, end: plan.at + RATE / 2, curve: "Linear" });
});
