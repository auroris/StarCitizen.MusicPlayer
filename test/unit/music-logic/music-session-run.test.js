// The session's log engine (music-session-run.js) on its own: the real
// timeline and engine over the shared fixtures, with no host and no begin().
import test from "node:test";
import assert from "node:assert/strict";
import { RATE } from "../../../src/music-logic/engine/engine.ts";
import { MusicSession } from "../../../src/music-logic/session/session.ts";
import { Record } from "../../../src/music-logic/session/record.ts";
import { Schedule } from "../../../src/music-logic/session/schedule.ts";
import { startCommands } from "../../../src/music-logic/session/start.ts";
import * as run from "../../../src/music-logic/session/run.ts";
import { world } from "../../helpers/music-fixtures.js";
import { EVENTS } from "../../helpers/music-session-setup.js";

// A session that is never started stands in as the records' owner (names,
// settings, the music root).
const owner = new MusicSession({ host: {}, ...world(), events: EVENTS, random: () => 0 });
const deps = (extra = {}) => ({
  catalog: owner.catalog,
  musicRoot: owner.musicRoot,
  makeRecord: (o) => new Record(owner, o),
  ...extra,
});
const x = deps();
const SEED = 7;
// Start-up, then G=C at 3 s: a1 plays, then c1 (entered at 434400, with a
// lead-in from 410400) repeats.
const COMMANDS = [
  ...startCommands("START", owner.setupState).map((c) => ({ ...c, at: 0 })),
  { type: "setGameSync", groups: { G: "C" }, parameters: {}, at: 3 * RATE, by: "input" },
];
const HEAD = 40 * RATE;

function fresh(commands = COMMANDS, head = HEAD, marks = []) {
  const d = run.derive(x, commands, marks, head, { seed: SEED });
  d.record.live = true;
  return { timeline: d.tl, record: d.record, marks: [...marks], head, seed: SEED, handoff: null, floor: 0 };
}
const state = (tl) => ({ time: tl.time, applied: tl.applied, engine: tl.engine.snapshot() });
const entries = (record) => record.entries.map((e) => [e.index, e.segmentId, e.origin, e.enteredAt]);
// What a fresh re-simulation of the log cut at T shows at t.
function expected(T, t) {
  const d = run.derive(x, COMMANDS.filter((c) => c.at <= T), [], t, { seed: SEED });
  return { state: state(d.tl), entries: entries(d.record) };
}
// A record that only keeps what it is fed.
function spy() {
  const fed = [],
    marks = [];
  return { fed, marks, record: { entries: [], feed: (r) => fed.push(r), mark: (m) => marks.push(m) } };
}

test("deriving the same log twice gives the same engine and entries", () => {
  const a = run.derive(x, COMMANDS, [], HEAD, { seed: SEED }),
    b = run.derive(x, COMMANDS, [], HEAD, { seed: SEED });
  assert.equal(a.tl.time, HEAD);
  assert.deepEqual(state(a.tl), state(b.tl));
  assert.deepEqual(entries(a.record), entries(b.record));
  assert.equal(a.record.entries[1].segmentId, "c1");
  assert.deepEqual(run.newTimeline(x, SEED).toJSON(), { seed: SEED, commands: [] });
  assert.equal(run.newTimeline(x, SEED).interval, run.INTERVAL);
});

test("seeking a branched log agrees with deriving it afresh", () => {
  for (const T of [2 * RATE, 3 * RATE, 420000, 20 * RATE]) {
    for (const t of [RATE, 3 * RATE, T, 420000, 434400, 25 * RATE]) {
      const st = fresh();
      run.branch(x, st, T);
      assert.equal(st.head, T);
      assert.equal(st.timeline.time, T);
      run.position(x, st, t);
      const want = expected(T, t);
      assert.deepEqual(state(st.timeline), want.state, "T=" + T + " t=" + t);
      if (t >= T) assert.deepEqual(entries(st.record), want.entries, "entries, T=" + T + " t=" + t);
      assert.equal(st.head, Math.max(T, t));
    }
  }
});

test("branching at the end of the log keeps it, and drops only later marks", () => {
  const marks = [
    { at: 0, entry: 0, id: "a" },
    { at: 3 * RATE, entry: 0, id: "b" },
    { at: 5 * RATE, entry: 0, id: "c" },
  ];
  const records = [];
  const y = deps({ makeRecord: () => (records.push(spy()), records.at(-1).record) });
  const d = run.derive(y, COMMANDS, marks, HEAD, { seed: SEED });
  const st = { timeline: d.tl, record: d.record, marks: [...marks], head: HEAD, seed: SEED, handoff: null, floor: 0 },
    tl = st.timeline;
  run.branch(y, st, HEAD);
  assert.equal(st.timeline, tl, "nothing to cut: the same timeline");
  run.branch(y, st, 3 * RATE);
  assert.notEqual(st.timeline, tl);
  assert.deepEqual(st.marks.map((m) => m.id), ["a", "b"]);
  assert.deepEqual(records.at(-1).marks.map((m) => m.id), ["a", "b"], "the new record gets them");
  assert.equal(st.record.live, true);
  assert.equal(st.timeline.length, COMMANDS.length, "a command at T stays");
  run.branch(y, st, 3 * RATE - 1);
  assert.equal(st.timeline.length, COMMANDS.length - 1);
});

test("derive hands the record the marks up to and at upTo, not after", () => {
  const s = spy();
  const marks = [{ at: 0 }, { at: RATE }, { at: RATE + 1 }];
  run.derive({ ...x, makeRecord: () => s.record }, COMMANDS, marks, RATE, { seed: SEED });
  assert.deepEqual(s.marks, marks.slice(0, 2));
});

test("a command logged at an event's time comes before the event", () => {
  // The first engine event after start-up.
  const probe = run.newTimeline(x, SEED, COMMANDS.slice(0, 2));
  probe.advance(1);
  const t = probe.next();
  assert.ok(t > 0);
  const command = { type: "setGameSync", groups: {}, parameters: { P: 1 }, at: t, by: "input" };
  const tl = run.newTimeline(x, SEED, [...COMMANDS.slice(0, 2), command]);
  const s = spy();
  run.runTo(x, tl, s.record, t);
  assert.equal(s.fed.at(-1).command.at, t, "the command at `to` is applied");
  assert.equal(tl.applied, 3);
  assert.equal(tl.engine.nextEventTime(), t, "the event at `to` is not");
  assert.equal(tl.time, t);
  run.runTo(x, tl, s.record, t + 1);
  const at = s.fed.filter((r) => r.at === t);
  assert.ok(at.length >= 2);
  assert.ok(at[0].command, "command first");
  assert.ok(at.slice(1).every((r) => !r.command), "then the events");
});

test("advancing behind the end of the log replays; at the end the log grows", () => {
  const st = fresh();
  run.position(x, st, 2 * RATE);
  run.advanceTo(x, st, 10 * RATE);
  assert.equal(st.timeline.time, 10 * RATE);
  assert.equal(st.head, HEAD);
  run.advanceTo(x, st, 5 * RATE);
  assert.equal(st.timeline.time, 10 * RATE, "never backwards");
  run.advanceTo(x, st, HEAD + RATE);
  assert.equal(st.head, HEAD + RATE);
  assert.deepEqual(state(st.timeline), expected(Infinity, HEAD + RATE).state);
});

test("seeking drops scheduled changes before the playhead and stops at the floor", () => {
  const st = fresh();
  const schedule = new Schedule([
    { kind: "keep", at: RATE },
    { kind: "keep", at: 2 * RATE },
    { kind: "keep", at: 4 * RATE },
  ]);
  run.position(x, st, 2 * RATE, schedule);
  assert.deepEqual(schedule.changes.map((c) => c.at), [2 * RATE, 4 * RATE]);
  st.floor = RATE;
  run.position(x, st, 0, schedule);
  assert.equal(st.timeline.time, RATE);
});

test("apply and mark log at the playhead", () => {
  const st = fresh(),
    s = spy();
  st.record = s.record;
  const T = st.timeline.time;
  run.apply(st, { type: "setGameSync", groups: { G: "B" }, parameters: {}, by: "input" });
  assert.equal(st.timeline.log.at(-1).at, T);
  assert.equal(st.timeline.length, COMMANDS.length + 1);
  run.mark(st, { entry: 1, id: "x" });
  assert.deepEqual(st.marks.at(-1), { at: T, entry: 1, id: "x" });
  assert.equal(s.fed.at(-1).command, st.timeline.log.at(-1));
  assert.equal(s.marks.at(-1), st.marks.at(-1));
});

test("a bounded run stops at its time limit or its step limit", () => {
  let calls = 0;
  const slow = deps({ now: () => (calls++, calls * 1500) });
  const tl = run.newTimeline(slow, SEED, COMMANDS);
  assert.throws(() => run.runTo(slow, tl, spy().record, HEAD, true), /replay limit/);
  assert.equal(calls, 3, "the deadline, then one check per step");
  calls = 0;
  run.derive(slow, COMMANDS, [], HEAD, { seed: SEED });
  assert.equal(calls, 0, "unbounded runs never read the clock");
  assert.throws(() => run.derive(slow, COMMANDS, [], HEAD, { seed: SEED, bounded: true }), /replay limit/);

  // A timeline that never runs out of events.
  let time = 0;
  const endless = {
    log: [],
    applied: 0,
    get time() {
      return time;
    },
    next: () => time,
    step: () => ({ at: time++, notes: [] }),
    mark() {},
    advance() {},
  };
  const still = deps({ now: () => 0 });
  assert.throws(() => run.runTo(still, endless, spy().record, Infinity, true), /replay limit/);
  assert.equal(time, run.REPLAY_STEPS);

  // A loaded log's limit is its steps alone: however slow, a log that ends loads.
  calls = 0;
  run.derive(slow, COMMANDS, [], HEAD, { seed: SEED, bounded: { steps: run.LOAD_STEPS } });
  assert.equal(calls, 0, "the clock is never read");
  time = 0;
  assert.throws(() => run.runTo(still, endless, spy().record, Infinity, { steps: 50 }), { message: run.TOO_LONG });
  assert.equal(time, 50);
});

test("a change in a piece's lead-in keeps the piece's entry", () => {
  const lead = fresh().record.entries[1],
    T = 420000;
  assert.ok(lead.origin < T && T < lead.enteredAt);
  const st = fresh();
  run.branch(x, st, T);
  assert.equal(st.record.entries[1], undefined, "cut off before the entry");
  const later = new Schedule([{ kind: "keep", at: lead.enteredAt + 1 }]);
  run.keepEntry(x, st, lead, 1, later);
  assert.equal(later.changes.length, 1, "a change still ahead stays");
  assert.equal(st.head, lead.enteredAt + 1);
  assert.equal(st.timeline.time, T, "the playhead is put back");
  assert.equal(st.record.entries[1].segmentId, "c1");

  // Nothing to keep, or a scheduled change due first: left alone.
  for (const [l, schedule] of [
    [null, new Schedule()],
    [lead, new Schedule([{ kind: "keep", at: lead.enteredAt }])],
  ]) {
    const s2 = fresh();
    run.branch(x, s2, T);
    run.keepEntry(x, s2, l, 1, schedule);
    assert.equal(s2.head, T);
    assert.equal(s2.record.entries[1], undefined);
  }
  const s3 = fresh(),
    tl = s3.timeline;
  run.keepEntry(x, s3, lead, 1, { next: () => assert.fail("not asked") });
  assert.equal(s3.timeline, tl, "the entry is still there");
});

test("catchUp makes what falls due at the end of the log", () => {
  const st = fresh(COMMANDS.slice(0, 2), 0);
  assert.equal(st.timeline.next(), 0);
  run.catchUp(x, st);
  assert.equal(st.head, 1);
  const tl = st.timeline.time;
  run.catchUp(x, st);
  assert.equal(st.timeline.time, tl, "nothing due: nothing done");
});

test("newRecord starts at a handoff's entry", () => {
  const seen = [];
  const y = deps({ makeRecord: (o) => (seen.push(o), o) });
  run.newRecord(y, { handoff: null }, { live: true });
  run.newRecord(y, { handoff: { at: 10, entered: 20 } });
  assert.deepEqual(seen, [{ floor: 0, live: true }, { floor: 20 }]);
});

test("a run ends at a standing Finish's exit cue: commands at it are made, events at it wait", () => {
  const exitAt = 3 * RATE,
    tl = run.newTimeline(x, SEED, COMMANDS),
    s = spy();
  let asked = 0;
  run.runTo(x, tl, s.record, HEAD, false, () => (asked++, { exitAt }));
  assert.ok(asked > 1, "asked before every step: a Finish can come to stand on the way");
  assert.equal(tl.time, exitAt);
  assert.equal(tl.applied, COMMANDS.length, "the command logged at the cue");
  assert.ok(s.fed.every((r) => r.command || r.at < exitAt), "no event at or after it");
  // No Finish standing: to the end.
  run.runTo(x, tl, s.record, HEAD, false, () => null);
  assert.equal(tl.time, HEAD);
});

test("derive reports no Finish for a log without one", () => {
  assert.equal(run.derive(x, COMMANDS, [], HEAD, { seed: SEED }).finish, null);
});

test("a mark its entry does not offer is refused before it reaches the log", () => {
  const st = fresh();
  const before = st.record.entries[0].pick;
  assert.throws(() => run.mark(st, { entry: 0, id: "nonexistent" }), /Invalid or incompatible/);
  assert.throws(() => run.mark(st, { entry: 99, id: "continue" }), /Invalid or incompatible/);
  assert.deepEqual(st.marks, [], "the log keeps no mark that would fail every later replay");
  assert.equal(st.record.entries[0].pick, before);
  run.mark(st, { entry: 0, id: "continue" });
  assert.deepEqual(st.marks, [{ at: st.timeline.time, entry: 0, id: "continue" }]);
  assert.doesNotThrow(() => run.derive(x, st.timeline.commands, st.marks, st.head, { seed: SEED }));
});
