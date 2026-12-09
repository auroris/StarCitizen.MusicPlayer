// Scheduled changes (music-session-schedule.js): the Schedule class on plain
// change records, and the timing searches on a real MusicTimeline over the
// shared fixture catalog.
import test from "node:test";
import assert from "node:assert/strict";
import { Catalog } from "../../../src/music-logic/engine/catalog.ts";
import { MusicTimeline } from "../../../src/music-logic/engine/timeline.ts";
import { MARGIN, RATE } from "../../../src/music-logic/engine/engine.ts";
import { startCommands } from "../../../src/music-logic/session/start.ts";
import { Schedule, inputTiming, lastPlan, latest, pickCommand, planOf } from "../../../src/music-logic/session/schedule.ts";
import { rule, world } from "../../helpers/music-fixtures.js";

const keep = (at, groups) => ({ kind: "keep", at, heard: at, command: { type: "setGameSync", groups, by: "keep" } });
const pick = (at, entry, option = "G=B") => ({ kind: "pick", at, heard: at + 10, entry, option, command: { type: "setGameSync", groups: { G: "B" }, by: "pick", entry, option } });
const input = (at, diff, ids) => ({ kind: "input", at, heard: at, diff, ids, command: { type: "setGameSync", ...diff, by: "input", input: ids } });

test("a schedule keeps its changes in time order, without changing what it was given", () => {
  const given = [keep(30, { G: "A" }), keep(10, { H: "X" })];
  const s = new Schedule(given);
  assert.deepEqual(s.changes.map((c) => c.at), [10, 30]);
  assert.deepEqual(given.map((c) => c.at), [30, 10]);
  assert.deepEqual(new Schedule().changes, []);
  assert.equal(new Schedule().held, null);
});

test("held is the listener's change, never a kept start setting", () => {
  const s = new Schedule([keep(10, { G: "A" })]);
  assert.equal(s.held, null);
  const p = pick(20, 0);
  s.hold(p);
  assert.equal(s.held, p);
  assert.deepEqual(s.changes.map((c) => c.kind), ["keep", "pick"]);
});

test("holding a change replaces the one held before; kept settings stay", () => {
  const s = new Schedule([keep(50, { G: "A" })]);
  s.hold(pick(20, 0));
  const i = input(40, { groups: { H: "X" }, parameters: {} }, ["H"]);
  s.hold(i);
  assert.deepEqual(s.changes.map((c) => c.kind), ["input", "keep"]);
  assert.equal(s.held, i);
});

test("a held change goes ahead of a kept setting due at the same moment", () => {
  const s = new Schedule([keep(20, { G: "A" })]);
  s.hold(pick(20, 0));
  assert.deepEqual(s.changes.map((c) => c.kind), ["pick", "keep"]);
});

test("release drops the held change, only of the kind asked for when given", () => {
  const s = new Schedule([keep(50, { G: "A" })]);
  s.hold(pick(20, 0));
  s.release("input");
  assert.equal(s.held?.kind, "pick", "a pick is not an input");
  s.release("pick");
  assert.equal(s.held, null);
  assert.equal(s.changes.length, 1, "the kept setting stays");
  s.release();
  assert.equal(s.changes.length, 1, "release never drops a kept setting");
});

test("take removes one change by identity", () => {
  const a = keep(10, { G: "A" }),
    b = keep(10, { G: "A" });
  const s = new Schedule([a, b]);
  s.take(b);
  assert.deepEqual(s.changes, [a]);
  assert.equal(s.changes[0], a);
});

test("kept settings give way to a newer value of the same group", () => {
  const s = new Schedule([keep(10, { G: "A", H: "X" }), keep(20, { G: "A" })]);
  s.hold(pick(15, 0));
  s.giveWay(["G"]);
  assert.deepEqual(
    s.changes.map((c) => [c.kind, c.command.groups]),
    [["keep", { H: "X" }], ["pick", { G: "B" }]],
    "a keep left with no group goes; the held pick is untouched",
  );
  assert.equal(s.changes[0].command.by, "keep", "the rest of the command stays");
});

test("next drops a held pick once the music has left its entry", () => {
  const p = pick(20, 1),
    k = keep(30, { G: "A" });
  const s = new Schedule([k]);
  s.hold(p);
  assert.equal(s.next({ index: 1 }), p, "its entry is playing");
  assert.equal(s.next({ index: 2 }), k, "another entry: the pick goes");
  assert.equal(s.held, null);
  const t = new Schedule();
  t.hold(pick(20, 0));
  assert.equal(t.next(null), null, "no entry playing at all");
  const u = new Schedule();
  const i = input(20, { groups: {}, parameters: {} }, []);
  u.hold(i);
  assert.equal(u.next({ index: 9 }), i, "held inputs do not belong to an entry");
  assert.equal(new Schedule().next({ index: 0 }), null);
});

test("pickFor names the option held for an entry", () => {
  const s = new Schedule();
  assert.equal(s.pickFor(0), null);
  s.hold(pick(20, 2, "G=C"));
  assert.equal(s.pickFor(2), "G=C");
  assert.equal(s.pickFor(1), null);
  s.hold(input(20, { groups: { G: "C" }, parameters: {} }, ["G"]));
  assert.equal(s.pickFor(2), null, "inputs are not a pick");
});

test("waiting and over describe held inputs, and nothing else", () => {
  const s = new Schedule([keep(5, { Z: "z" })]);
  const sync = { groups: { G: "A", H: "X" }, parameters: { p: 1 } };
  assert.deepEqual(s.waiting(), new Set());
  assert.equal(s.over(sync), sync, "nothing held: the same object");
  s.hold(pick(10, 0));
  assert.deepEqual(s.waiting(), new Set());
  assert.equal(s.over(sync), sync);
  s.hold(input(10, { groups: { G: "B", H: null }, parameters: { p: 2, q: 3 } }, ["G", "H", "p", "q"]));
  assert.deepEqual(s.waiting(), new Set(["G", "H", "p", "q"]));
  assert.deepEqual(s.over({ groups: { G: "A", H: "X" }, parameters: { p: 1 } }), { groups: { G: "B" }, parameters: { p: 2, q: 3 } });
});

test("over changes the sync it is given in place (applySync)", () => {
  const s = new Schedule();
  s.hold(input(10, { groups: { G: "B" }, parameters: {} }, ["G"]));
  const sync = { groups: { G: "A" }, parameters: {} };
  const out = s.over(sync);
  assert.equal(out, sync);
  assert.equal(sync.groups.G, "B");
});

test("preview lists the commands due from now until a time, each at its moment", () => {
  const s = new Schedule([keep(10, { H: "X" }), keep(30, { G: "A" })]);
  s.hold(pick(20, 0));
  assert.deepEqual(s.preview().map((c) => [c.at, c.by]), [[10, "keep"], [20, "pick"], [30, "keep"]]);
  assert.deepEqual(s.preview(30).map((c) => c.at), [10, 20], "until is exclusive");
  assert.deepEqual(s.preview(Infinity, 20).map((c) => c.at), [20, 30], "now is inclusive");
  assert.deepEqual(s.preview(30, 11), [{ type: "setGameSync", groups: { G: "B" }, by: "pick", entry: 0, option: "G=B", at: 20 }]);
});

test("saved is a deep copy that builds the same schedule", () => {
  const s = new Schedule([keep(10, { H: "X" })]);
  s.hold(pick(20, 0));
  const saved = s.saved();
  saved[0].command.groups.H = "Y";
  assert.equal(s.changes[0].command.groups.H, "X");
  assert.deepEqual(new Schedule(s.saved()).changes, s.changes);
  assert.equal(new Schedule(s.saved()).held.kind, "pick");
});

test("pickCommand makes an option's changes as a pick command", () => {
  const e = { index: 3, choices: new Map([["G=B", { changes: [["G", "B"], ["H", "X"]] }]]) };
  assert.deepEqual(pickCommand(e, "G=B"), { type: "setGameSync", groups: { G: "B", H: "X" }, by: "pick", entry: 3, option: "G=B" });
  assert.throws(() => pickCommand(e, "nope"), TypeError);
});

// ── Timing, on a1 (entry cue 1 s, exit cue 9 s; origin 50 ms) ──────────────
function playing(seconds = 1.5, tweak) {
  const w = world();
  tweak?.(w);
  const catalog = new Catalog(w),
    tl = new MusicTimeline({ catalog, seed: 0 });
  for (const c of startCommands("START", { groups: { G: "A" }, parameters: {} })) tl.command(c);
  tl.advance(Math.round(seconds * RATE));
  const lane = tl.engine.lanes().find((l) => l.root === "MUSIC"),
    v = tl.engine.voices().find((x) => x.id === lane.cur);
  return { tl, catalog, v, limit: Math.min(v.exitAt, v.stopAt) };
}
const G = (value) => ({ type: "setGameSync", groups: { G: value } });
const H = { type: "setGameSync", groups: { H: "X" } };
const EXIT = 434400; // a1's exit cue: 50 ms + 9 s

test("the timing fixture: a1 playing from its lead-in", () => {
  const { tl, v, limit } = playing();
  assert.deepEqual([tl.time, v.segment, v.origin, v.entryAt, v.exitAt, limit], [72000, "a1", 2400, 50400, EXIT, EXIT]);
});

test("planOf previews a change and returns the transition it plans on the lane, or null", () => {
  const { tl } = playing();
  const b = planOf(tl, "MUSIC", G("B"), tl.time);
  assert.deepEqual([b.at, b.boundary, b.commitAt, b.sync, b.target], [72000, 146400, 98400, "NextBar", "PB"]);
  const c = planOf(tl, "MUSIC", G("C"), tl.time);
  assert.deepEqual([c.boundary, c.sync], [EXIT, "ExitMarker"]);
  assert.equal(planOf(tl, "MUSIC", H, tl.time), null, "nothing hangs on H");
  assert.equal(planOf(tl, "CTRL", G("B"), tl.time), null, "another lane");
  assert.equal(planOf(tl, "MUSIC", G("A"), tl.time), null, "no change");
  assert.equal(tl.time, 72000, "the timeline does not move");
});

test("planOf at a later time plans from there", () => {
  const { tl } = playing();
  const p = planOf(tl, "MUSIC", G("B"), 3.5 * RATE);
  assert.equal(p.at, 3.5 * RATE);
  assert.ok(p.boundary > 146400);
});

test("lastPlan finds the last moment a change is still heard by the limit", () => {
  const { tl, limit } = playing();
  const b = lastPlan(tl, "MUSIC", G("B"), limit);
  assert.equal(b.at, limit - MARGIN, "the exit cue's own cutoff");
  assert.ok(b.plan.boundary <= limit);
  assert.equal(lastPlan(tl, "MUSIC", H, limit), null, "a change that plans nothing");
  assert.equal(lastPlan(tl, "MUSIC", G("B"), tl.time + 10), null, "already too late");
});

test("latest makes a change near its commit point, heard at the last point before the limit", () => {
  const { tl, limit } = playing();
  assert.deepEqual(latest(tl, "MUSIC", G("B"), limit), { at: 386400, heard: EXIT });
  assert.deepEqual(latest(tl, "MUSIC", G("C"), limit), { at: 362400, heard: EXIT });
  assert.equal(latest(tl, "MUSIC", H, limit), null);
});

test("latest returns null when waiting gains nothing", () => {
  // Past C's commit point the change is made now anyway.
  const { tl, limit } = playing(8);
  assert.equal(latest(tl, "MUSIC", G("C"), limit), null);
});

test("inputTiming: 'now', or no piece playing, never waits", () => {
  const { tl, catalog } = playing();
  for (const c of [G("B"), G("C"), H]) assert.equal(inputTiming(tl, "MUSIC", catalog, "now", c), null);
  const idle = new MusicTimeline({ catalog, seed: 0 });
  assert.equal(inputTiming(idle, "MUSIC", catalog, "bar", H), null);
  assert.equal(inputTiming(tl, "NOWHERE", catalog, "bar", H), null);
});

test("inputTiming: a change that only alters the mix is made on the point itself", () => {
  const { tl, catalog } = playing();
  assert.deepEqual(inputTiming(tl, "MUSIC", catalog, "beat", H), { at: 74400, heard: 74400 });
  assert.deepEqual(inputTiming(tl, "MUSIC", catalog, "bar", H), { at: 146400, heard: 146400 });
  assert.deepEqual(inputTiming(tl, "MUSIC", catalog, "last", H), { at: EXIT, heard: EXIT });
});

test("inputTiming: a change whose rule waits that long anyway is made now", () => {
  const { tl, catalog } = playing();
  // B's rule waits for the next bar, C's for the exit cue.
  for (const when of ["beat", "bar"]) assert.equal(inputTiming(tl, "MUSIC", catalog, when, G("B")), null, "B " + when);
  for (const when of ["beat", "bar", "last"]) assert.equal(inputTiming(tl, "MUSIC", catalog, when, G("C")), null, "C " + when);
});

// C is left for at once, and heard after c1's half-second lead-in: 0.55 s on.
const slow = (w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[1] = rule("PC", "Immediate"));
const LEAD = MARGIN + RATE / 2;

test("inputTiming: a transition too slow for the next line is timed for the first it can reach", () => {
  // 2.8 s: a1's next beat and bar are at 3.05 s, sooner than C can be heard.
  const { tl, catalog } = playing(2.8, slow);
  assert.equal(planOf(tl, "MUSIC", G("C"), tl.time).boundary, tl.time + LEAD);
  const beat = 3.55 * RATE,
    bar = 5.05 * RATE;
  assert.deepEqual(inputTiming(tl, "MUSIC", catalog, "beat", G("C")), { at: beat - LEAD, heard: beat });
  assert.deepEqual(inputTiming(tl, "MUSIC", catalog, "bar", G("C")), { at: bar - LEAD, heard: bar });
  // In time for the line, it is held for that one.
  const early = playing(2.2, slow);
  assert.deepEqual(inputTiming(early.tl, "MUSIC", early.catalog, "bar", G("C")), { at: 3.05 * RATE - LEAD, heard: 3.05 * RATE });
});

test("inputTiming: a transition made now that lands on a line is not held", () => {
  // 2.5 s: heard at 3.05 s, a beat and a bar line.
  const { tl, catalog } = playing(2.5, slow);
  for (const when of ["beat", "bar"]) assert.equal(inputTiming(tl, "MUSIC", catalog, when, G("C")), null, when);
});

test("inputTiming: a rule's own point that waiting cannot move onto a line is not waited for", () => {
  // D's rule waits for a1's cue at 4.05 s: a beat line, between two bars.
  const { tl, catalog } = playing();
  assert.equal(planOf(tl, "MUSIC", G("D"), tl.time).boundary, 4.05 * RATE);
  for (const when of ["beat", "bar"]) assert.equal(inputTiming(tl, "MUSIC", catalog, when, G("D")), null, when);
});

test("inputTiming: with no line left in the piece playing, a change is made now", () => {
  // 8.7 s: a1's last point is its exit cue at 9.05 s, too soon for C.
  const { tl, catalog } = playing(8.7, slow);
  for (const when of ["beat", "bar", "last"]) assert.equal(inputTiming(tl, "MUSIC", catalog, when, G("C")), null, when);
});

test("inputTiming: held for the last point, a change is timed so its transition lands on the exit cue", () => {
  const { tl, catalog } = playing();
  assert.deepEqual(inputTiming(tl, "MUSIC", catalog, "last", G("B")), { at: 386400, heard: EXIT });
});

test("inputTiming: once the next piece has taken over, its own points count", () => {
  // a2 follows a1 from a1's exit cue; its own exit cue is 19.5 s into it.
  const { tl, catalog, v } = playing(9.2);
  assert.equal(v.segment, "a2");
  assert.deepEqual(inputTiming(tl, "MUSIC", catalog, "last", H), { at: v.origin + 19.5 * RATE, heard: v.origin + 19.5 * RATE });
});

test("inputTiming: a point already passed is not waited for", () => {
  // On a1's exit cue itself, before a2 takes over the lane.
  const { tl, catalog, v } = playing(9.05);
  assert.deepEqual([v.segment, tl.time], ["a1", EXIT]);
  for (const when of ["beat", "bar", "last"]) assert.equal(inputTiming(tl, "MUSIC", catalog, when, H), null, when);
});

test("planOf finds a transition a ramped parameter plans as its glide arrives on the threshold", () => {
  const w = world();
  w.settings.switchGroups = { G: { parameter: "p", points: [[0, "A"], [10, "B"]] } };
  w.settings.ramps = { p: { type: "SlewRate", up: 20, down: 20 } };
  const tl = new MusicTimeline({ catalog: new Catalog(w), seed: 0 });
  for (const c of startCommands("START", { groups: {}, parameters: { p: 0 } })) tl.command(c);
  tl.advance(1.5 * RATE);
  // 0 → 10 at 20/s: p reaches B's threshold on the glide's last sample.
  const p = planOf(tl, "MUSIC", { type: "setGameSync", groups: { G: null }, parameters: { p: 10 } }, tl.time);
  assert.deepEqual([p?.at, p?.target], [tl.time + RATE / 2, "PB"]);
});
