// The transport (music-session-transport.js) on a plain stand-in for the
// session: what each action sets, calls and supersedes. Starting a log
// (the private open(), via begin) needs a real catalog, start planning and
// timeline and is left to the session tests.
import test from "node:test";
import assert from "node:assert/strict";
import { MARGIN, RATE } from "../../../src/music-logic/engine/engine.ts";
import { Schedule } from "../../../src/music-logic/session/schedule.ts";
import { begin, pause, playFrom, playPause, reset, seek, seekLog, stop } from "../../../src/music-logic/session/transport.ts";

const entry = (index, origin, o = {}) => ({ index, voice: "v" + index, origin: origin * RATE, enteredAt: origin * RATE, duration: 10, exit: 10, ...o });

function stub(o = {}) {
  const calls = [];
  const s = {
    calls,
    phase: "paused",
    awaiting: null,
    transportGen: 0,
    active: true,
    trial: null,
    epochs: 0,
    base: 0,
    floor: 0,
    startEvent: "START",
    library: { segmentId: "a1" },
    parked: null,
    moved: false,
    entries: [entry(0, 0), entry(1, 10), entry(2, 20)],
    schedule: new Schedule(),
    timeline: { time: 0 },
    record: { voice: () => null },
    host: {
      halt: () => calls.push("halt"),
      activate: async () => calls.push("activate"),
      resume: async () => calls.push("resume"),
      suspend: async () => calls.push("suspend"),
    },
    clock: () => 0,
    at: () => ({ index: 1, seconds: 2 }),
    entryTime: (e, seconds) => e.origin + Math.round(seconds * RATE),
    position(t) {
      calls.push(["position", t]);
      this.timeline.time = t;
    },
    safely: (fn) => fn(),
    step: (path) => calls.push(["step", path]),
    clear: () => calls.push("clear"),
    setupSync: () => ({ groups: { G: "set" }, parameters: {} }),
    selectedOf: () => "continue",
    ...o,
  };
  return s;
}
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};

test("playFrom: playing, it is heard from there at once", () => {
  const s = stub({ phase: "playing", safely: (fn) => s.calls.push("tick") });
  playFrom(s, 1, 2);
  assert.deepEqual([s.epoch.n, s.epoch.lead, s.stalled, s.moved], [1, MARGIN, true, false]);
  assert.deepEqual(s.calls, ["tick"]);
});

test("playFrom: paused, from there on the next play; stopped, parked there too", () => {
  const paused = stub();
  playFrom(paused, 1, 2);
  assert.deepEqual([paused.moved, paused.parked], [true, null]);
  const stopped = stub({ phase: "stopped" });
  playFrom(stopped, 1, 2);
  assert.deepEqual([stopped.moved, stopped.parked], [true, { index: 1, seconds: 2 }]);
});

test("seek clamps to the piece and moves the playhead there", () => {
  const s = stub();
  s.schedule.hold({ kind: "pick", at: 5, entry: 1, option: "o", command: {} });
  seek(s, 1, 3);
  assert.deepEqual(s.calls, ["halt", ["position", 13 * RATE]]);
  assert.equal(s.schedule.held, null, "a held change gives way");
  assert.equal(s.moved, true);
  s.calls.length = 0;
  seek(s, 1, 99);
  assert.deepEqual(s.calls.at(-1), ["position", 20 * RATE], "no further than the piece's end");
  seek(s, 1, -5);
  assert.deepEqual(s.calls.at(-1), ["position", 10 * RATE]);
  seek(s, 1, "x");
  assert.deepEqual(s.calls.at(-1), ["position", 10 * RATE], "not a number: its start");
});

test("seek does nothing to an entry that is not there, or before the start", () => {
  const s = stub();
  seek(s, 7, 0);
  seek(stub({ phase: "setup" }), 0, 0);
  assert.deepEqual(s.calls, []);
});

test("seekLog finds the entry under a time on the whole log's bar", () => {
  const s = stub();
  seekLog(s, 12.5);
  assert.deepEqual(s.calls.at(-1), ["position", 12.5 * RATE]);
  seekLog(s, 20);
  assert.deepEqual(s.calls.at(-1), ["position", 20 * RATE], "on an entry's start: that entry");
  seekLog(s, -3);
  assert.deepEqual(s.calls.at(-1), ["position", 0]);
  seekLog(s, 500);
  assert.deepEqual(s.calls.at(-1), ["position", 30 * RATE], "past the end: the end of the last entry");
  const empty = stub({ entries: [] });
  seekLog(empty, 3);
  assert.deepEqual(empty.calls, []);
});

test("stop parks at the start of the entry playing", () => {
  const s = stub({ phase: "playing", awaiting: "start", transportGen: 2 });
  stop(s);
  assert.equal(s.phase, "stopped");
  assert.deepEqual(s.parked, { index: 1, seconds: 0 });
  assert.deepEqual([s.transportGen, s.awaiting], [3, null]);
  assert.deepEqual(s.calls, ["halt", "resume", ["position", 10 * RATE]], "the host resumes, so it can play again");
});

test("stop keeps a parked entry, and with no entry only stops", () => {
  const s = stub({ phase: "stopped", parked: { index: 2, seconds: 4 } });
  stop(s);
  assert.deepEqual(s.parked, { index: 2, seconds: 0 });
  const none = stub({ phase: "playing", entries: [], at: () => ({ index: -1, seconds: 0 }) });
  stop(none);
  assert.deepEqual(none.parked, { index: 0, seconds: 0 });
  assert.ok(!none.calls.some((c) => c[0] === "position"));
});

test("stop before the start only cancels a start still activating", () => {
  const starting = stub({ phase: "setup", awaiting: "start", transportGen: 5 });
  stop(starting);
  assert.deepEqual([starting.transportGen, starting.awaiting, starting.calls], [6, null, []]);
  const idle = stub({ phase: "setup" });
  stop(idle);
  assert.deepEqual([idle.transportGen, idle.calls], [0, []]);
});

test("reset goes back to the set-up, as an undo step", () => {
  const s = stub({ phase: "playing", awaiting: "pause" });
  reset(s);
  assert.deepEqual(s.calls, [["step", "reset"], "halt", "resume", "clear"]);
  assert.deepEqual([s.phase, s.library, s.awaiting, s.transportGen], ["setup", null, null, 1]);
  assert.deepEqual(s.setupState, { groups: { G: "set" }, parameters: {} });
  const setup = stub({ phase: "setup" });
  reset(setup);
  assert.deepEqual(setup.calls, [], "nothing to reset before the start");
});

test("pause suspends the host; a newer action supersedes its end", async () => {
  const s = stub({ phase: "playing" });
  const d = deferred();
  s.host.suspend = () => d.promise;
  const p = pause(s);
  assert.deepEqual([s.phase, s.awaiting, s.transportGen], ["paused", "pause", 1]);
  s.transportGen++;
  d.resolve();
  await p;
  assert.equal(s.awaiting, "pause", "left to the newer action");
  const t = stub({ phase: "playing" });
  await pause(t);
  assert.deepEqual([t.phase, t.awaiting, t.calls], ["paused", null, ["suspend"]]);
});

test("pause does nothing when neither playing nor starting", async () => {
  for (const phase of ["paused", "stopped", "setup"]) {
    const s = stub({ phase });
    await pause(s);
    assert.deepEqual([s.calls, s.transportGen], [[], 0], phase);
  }
  const starting = stub({ phase: "setup", awaiting: "start" });
  await pause(starting);
  assert.deepEqual([starting.calls, starting.awaiting], [["suspend"], null], "a start still activating is suspended");
});

test("pause during an audition keeps the session paused when it ends", async () => {
  const s = stub({ phase: "paused", trial: { resume: true } });
  await pause(s);
  assert.equal(s.trial, null);
  assert.equal(s.phase, "paused");
  assert.deepEqual(s.calls, ["halt", "suspend"]);
});

test("play from paused resumes the host and plays on where it was", async () => {
  const s = stub({ safely: (fn) => (s.phase === "playing" ? s.calls.push("tick") : fn()) });
  await playPause(s);
  assert.deepEqual([s.phase, s.awaiting, s.active], ["playing", null, true]);
  assert.deepEqual(s.calls, ["resume", "tick"]);
  assert.equal(s.epoch, undefined, "not moved: the same epoch");
});

test("play after the playhead moved starts a new epoch, waiting for audio", async () => {
  const s = stub({ moved: true, timeline: { time: 500 } });
  const safely = s.safely;
  s.safely = (fn) => (s.phase === "playing" ? s.calls.push("tick") : safely(fn));
  await playPause(s);
  assert.deepEqual(s.calls, ["resume", "halt", "tick"]);
  assert.deepEqual([s.epoch.n, s.epoch.from, s.stalled, s.moved], [1, 500, true, false]);
});

test("play from stopped starts again from where it was parked, activating a host not yet active", async () => {
  const s = stub({ phase: "stopped", active: false, parked: { index: 2, seconds: 1.5 } });
  const safely = s.safely;
  s.safely = (fn) => (s.phase === "playing" ? s.calls.push("tick") : safely(fn));
  await playPause(s);
  assert.deepEqual(s.calls, ["activate", "halt", ["position", 21.5 * RATE], "halt", "tick"]);
  assert.deepEqual([s.phase, s.parked, s.moved], ["playing", null, false]);
});

test("play while a start is under way does nothing", async () => {
  const s = stub({ awaiting: "start" });
  await playPause(s);
  assert.deepEqual([s.calls, s.phase], [[], "paused"]);
});

test("play while a pause is still taking effect supersedes it", async () => {
  const s = stub({ phase: "playing", safely: (fn) => (s.phase === "playing" ? s.calls.push("tick") : fn()) });
  const d = deferred();
  s.host.suspend = () => (s.calls.push("suspend"), d.promise);
  const paused = pause(s);
  assert.deepEqual([s.phase, s.awaiting], ["paused", "pause"]);
  await playPause(s);
  assert.deepEqual([s.phase, s.awaiting, s.transportGen], ["playing", null, 2], "played, not dropped");
  assert.deepEqual(s.calls, ["suspend", "resume", "tick"], "the host resumed after the suspend");
  d.resolve();
  await paused;
  assert.deepEqual([s.phase, s.awaiting], ["playing", null], "the pause, settling late, changes nothing");
});

test("play superseded while activating does not start", async () => {
  const s = stub();
  const d = deferred();
  s.host.resume = () => d.promise;
  const p = playPause(s);
  assert.equal(s.awaiting, "start");
  s.phase = "stopped"; // e.g. a stop came in meanwhile
  d.resolve();
  await p;
  assert.equal(s.phase, "stopped");
  assert.equal(s.awaiting, null, "its own generation: cleared");
});

test("play while playing pauses; during an audition that resumes, it only ends the audition", async () => {
  const s = stub({ phase: "playing" });
  await playPause(s);
  assert.equal(s.phase, "paused");
  const a = stub({ phase: "paused", trial: { resume: true }, timeline: { time: 0 } });
  await playPause(a);
  assert.deepEqual([a.trial, a.phase, a.stalled], [null, "playing", true], "the session takes up playing again");
  assert.deepEqual(a.calls, ["halt"]);
});

test("begin does nothing unless in set-up with a start event and no start under way", async () => {
  for (const o of [{ phase: "paused" }, { phase: "setup", startEvent: null }, { phase: "setup", awaiting: "start" }]) {
    const s = stub(o);
    await begin(s);
    assert.deepEqual(s.calls, [], JSON.stringify(o));
  }
});

test("begin superseded while the host activates opens no log", async () => {
  const s = stub({ phase: "setup", active: false });
  const d = deferred();
  s.host.activate = () => d.promise;
  const p = begin(s);
  assert.deepEqual([s.awaiting, s.transportGen], ["start", 1]);
  stop(s); // cancels the start
  d.resolve();
  await p;
  assert.deepEqual([s.phase, s.active, s.awaiting, s.transportGen], ["setup", false, null, 2]);
});
