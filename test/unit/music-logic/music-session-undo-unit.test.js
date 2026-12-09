// Undo and redo (music-session-undo.js) on a plain stand-in for the session:
// only the fields and methods the module touches. Re-simulation (derive) is
// stubbed, so what is checked is the stack handling and what adopt sets.
import test from "node:test";
import assert from "node:assert/strict";
import { INVALID } from "../../../src/music-logic/session/record.ts";
import { readLog } from "../../../src/music-logic/session/log.ts";
import { Schedule } from "../../../src/music-logic/session/schedule.ts";
import { TOO_LONG } from "../../../src/music-logic/session/run.ts";
import { adopt, checkpoint, revert } from "../../../src/music-logic/session/undo.ts";
import { world } from "../../helpers/music-fixtures.js";

const START = [
  { type: "postEvent", event: "START", at: 0, by: "start" },
  { type: "setGameSync", groups: { G: "A" }, parameters: {}, at: 0, by: "start" },
];
const fakeTimeline = (commands, time) => ({ log: structuredClone(commands), commands: structuredClone(commands), time });

function stub(o = {}) {
  const calls = [];
  const s = {
    calls,
    nodes: world().nodes,
    starts: [{ id: "START" }, { id: "SET_B" }],
    seed: 1,
    startEvent: "START",
    chosen: { groups: { G: "A" }, parameters: {} },
    handoff: null,
    head: 1000,
    marks: [],
    entries: [],
    undos: [],
    redos: [],
    schedule: new Schedule(),
    trial: null,
    phase: "paused",
    transportGen: 0,
    awaiting: null,
    epochs: 0,
    base: 0,
    timeline: fakeTimeline(START, 500),
    host: {
      halt: () => calls.push("halt"),
      setBase: (b) => calls.push(["setBase", b]),
      suspend: async () => calls.push("suspend"),
    },
    setupRoots() {
      calls.push(["setupRoots", this.startEvent]);
    },
    derive(commands, marks, head, options) {
      calls.push(["derive", commands.length, marks.length, head, options]);
      if (this.failDerive) throw Error("replay failed");
      return { tl: fakeTimeline(commands, head), record: { live: false, entries: [] } };
    },
    clear() {
      calls.push("clear");
    },
    clock: () => 42,
    position(t) {
      calls.push(["position", t]);
      this.timeline.time = t;
    },
    safely: (fn) => calls.push(["safely", typeof fn]),
    ...o,
  };
  return s;
}
// Changes the stand-in's log, as an edit would.
const edit = (s, command, time = s.timeline.time) => {
  const commands = [...s.timeline.log, { ...command, at: time }];
  s.timeline = fakeTimeline(commands, time);
  s.head = Math.max(s.head, time);
};

test("checkpoint does nothing before there is a log", () => {
  const s = stub({ timeline: null });
  s.redos = [{}];
  checkpoint(s);
  assert.deepEqual([s.undos.length, s.redos.length], [0, 1]);
});

test("checkpoint keeps the log, the playhead and the changes scheduled, and drops the redos", () => {
  const s = stub();
  s.schedule = new Schedule([{ kind: "keep", at: 700, command: { type: "setGameSync", groups: { H: "X" }, by: "keep" } }]);
  s.marks = [{ at: 100, entry: 0, id: "continue" }];
  s.redos = [{ key: "old" }];
  checkpoint(s);
  assert.deepEqual(s.redos, []);
  assert.equal(s.undos.length, 1);
  const [x] = s.undos;
  assert.equal(x.at, 500);
  assert.deepEqual(x.changes, s.schedule.changes);
  assert.notEqual(x.changes, s.schedule.changes, "a copy");
  const data = readLog(x.log, s);
  const { head, layers, ...rest } = JSON.parse(x.log);
  assert.equal(x.key, JSON.stringify(rest) + JSON.stringify(s.schedule.changes), "the saved log but for its end and layers, with the changes");
  assert.equal(x.log.includes('"required"'), false, "without what the music depends on, derived again on loading");
  assert.deepEqual([data.seed, data.startEvent, data.head, data.commands, data.marks], [1, "START", 1000, START, s.marks]);
});

test("at most a hundred states are kept, the oldest dropped first", () => {
  const s = stub();
  for (let i = 0; i < 105; i++) {
    s.timeline.time = i;
    checkpoint(s);
  }
  assert.equal(s.undos.length, 100);
  assert.deepEqual([s.undos[0].at, s.undos.at(-1).at], [5, 104]);
});

test("reverting with nothing to return to changes nothing", () => {
  const s = stub();
  revert(s, s.undos, s.redos);
  assert.deepEqual([s.undos, s.redos, s.calls], [[], [], []]);
});

test("revert returns to the last state, keeping this one on the other stack", () => {
  const s = stub();
  checkpoint(s);
  edit(s, { type: "setState", group: "G", value: "B", by: "game" }, 800);
  s.schedule = new Schedule([{ kind: "keep", at: 900, command: { type: "setGameSync", groups: { H: "X" }, by: "keep" } }]);
  revert(s, s.undos, s.redos);
  assert.equal(s.undos.length, 0);
  assert.equal(s.redos.length, 1);
  assert.equal(s.redos[0].at, 800, "the state left, for redo");
  assert.equal(s.redos[0].changes.length, 1);
  assert.deepEqual(s.timeline.log, START, "the log as it stood");
  assert.equal(s.timeline.time, 500, "the playhead put back");
  assert.deepEqual(s.schedule.changes, [], "with the changes then scheduled");
  assert.equal(s.phase, "paused");
  assert.deepEqual(s.calls.at(-1), ["position", 500]);
  // And forward again.
  revert(s, s.redos, s.undos);
  assert.equal(s.timeline.log.length, 3);
  assert.equal(s.timeline.time, 800);
  assert.equal(s.schedule.changes[0].at, 900);
  assert.deepEqual([s.undos.length, s.redos.length], [1, 0]);
});

test("revert passes over states that are the same as now, and drops them", () => {
  const s = stub();
  checkpoint(s);
  edit(s, { type: "setState", group: "G", value: "B", by: "game" }, 800);
  checkpoint(s);
  s.timeline.time = 900; // the playhead alone moved: the same log and changes
  checkpoint(s);
  revert(s, s.undos, s.redos);
  assert.equal(s.undos.length, 0, "both idle states and the one before went");
  assert.deepEqual(s.timeline.log, START);
  assert.equal(s.redos[0].at, 900);
});

test("revert does nothing, and keeps nothing, when every state left is the same as now", () => {
  const s = stub();
  checkpoint(s);
  checkpoint(s);
  revert(s, s.undos, s.redos);
  assert.deepEqual([s.undos.length, s.redos.length], [0, 0], "the idle states were used up");
  assert.ok(!s.calls.includes("clear"));
});

test("revert while playing plays on from the state returned to", () => {
  const s = stub({ phase: "playing" });
  checkpoint(s);
  edit(s, { type: "setState", group: "G", value: "B", by: "game" }, 800);
  revert(s, s.undos, s.redos);
  assert.equal(s.phase, "playing");
  assert.equal(s.moved, false);
  assert.equal(s.stalled, true, "waiting for the first audio again");
  // adopt put the base at the clock's now: playback starts MARGIN (2400) from now.
  assert.deepEqual(s.epoch, { n: 1, from: 500, offset: 2400 - 500, lead: 2400 });
  assert.deepEqual(s.calls.at(-1), ["safely", "function"], "and a tick");
});

test("revert from a session without a log keeps its setup, to be returned to", () => {
  const s = stub();
  checkpoint(s);
  const kept = s.undos[0];
  s.timeline = null;
  s.position = function (t) {
    this.calls.push(["position", t]);
  };
  revert(s, s.undos, s.redos);
  assert.deepEqual(s.redos.map((x) => x.setup), [{ startEvent: "START", chosen: { groups: { G: "A" }, parameters: {} } }]);
  assert.equal(s.timeline.time, 1000, "the re-simulated log, at its head");
  assert.deepEqual(s.calls.at(-1), ["position", kept.at]);
});

test("adopt re-simulates a saved log and takes it on, paused", () => {
  const s = stub({ phase: "playing", transportGen: 4, awaiting: "start", library: { segmentId: "a1" } });
  const data = {
    version: 2,
    seed: 77,
    startEvent: "SET_B",
    chosen: { groups: { G: "C" }, parameters: { p: 1 } },
    handoff: { at: 300, entered: 400 },
    head: 900,
    commands: START,
    marks: [{ at: 450, entry: 0, id: "continue" }],
    layers: [[0, 2, 1]],
  };
  adopt(s, data, true);
  const derive = s.calls.find((c) => c[0] === "derive");
  assert.deepEqual(derive.slice(0, 4), ["derive", 2, 1, 900]);
  assert.deepEqual(derive[4], { seed: 77, floor: 400, layers: new Map([[0, { total: 2, audible: 1 }]]), bounded: true });
  assert.deepEqual(s.calls.filter((c) => typeof c === "string"), ["halt", "clear"], "halted, then cleared");
  assert.deepEqual(s.calls[0], ["setupRoots", "SET_B"], "roots for the log's start event first");
  assert.equal(s.transportGen, 5, "a transport action still waiting is superseded");
  assert.equal(s.awaiting, null);
  assert.deepEqual(
    [s.seed, s.startEvent, s.handoff, s.floor, s.head, s.library, s.phase, s.moved],
    [77, "SET_B", data.handoff, 300, 900, null, "paused", true],
  );
  assert.deepEqual(s.chosen, data.chosen);
  assert.notEqual(s.chosen, data.chosen, "copied");
  assert.deepEqual(s.marks, data.marks);
  assert.notEqual(s.marks, data.marks, "copied");
  assert.equal(s.timeline.time, 900);
  assert.equal(s.record.live, true);
  assert.equal(s.base, 42, "a new base on the host's clock");
  assert.deepEqual(s.calls.at(-1), ["setBase", 42]);
});

test("adopt without a handoff starts from the top; bounded defaults to false", () => {
  const s = stub();
  adopt(s, { seed: 3, startEvent: "START", chosen: { groups: {}, parameters: {} }, handoff: null, head: 10, commands: START, marks: [], layers: [] });
  const derive = s.calls.find((c) => c[0] === "derive");
  assert.deepEqual(derive[4], { seed: 3, floor: 0, layers: new Map(), bounded: false });
  assert.equal(s.floor, 0);
});

test("a log that fails to re-simulate leaves the session as it was", () => {
  const s = stub({ failDerive: true });
  const timeline = s.timeline;
  assert.throws(
    () => adopt(s, { seed: 3, startEvent: "SET_B", chosen: { groups: {}, parameters: {} }, handoff: null, head: 10, commands: START, marks: [], layers: [] }),
    (e) => e.message === INVALID && e.cause?.message === "replay failed",
  );
  assert.equal(s.startEvent, "START");
  assert.deepEqual(
    s.calls.filter((c) => c[0] === "setupRoots"),
    [["setupRoots", "SET_B"], ["setupRoots", "START"]],
    "roots set back",
  );
  assert.equal(s.timeline, timeline);
  assert.equal(s.transportGen, 0);
  assert.ok(!s.calls.includes("halt"));
});

test("a log over the replay limit says so, and is not called invalid", () => {
  const s = stub({ derive: () => { throw Error(TOO_LONG); } });
  assert.throws(
    () => adopt(s, { seed: 3, startEvent: "SET_B", chosen: { groups: {}, parameters: {} }, handoff: null, head: 10, commands: START, marks: [], layers: [] }, true),
    { message: TOO_LONG },
  );
  assert.equal(s.startEvent, "START", "the session left as it was");
});

test("adopt ends an audition first", () => {
  const s = stub({ trial: { resume: false } });
  adopt(s, { seed: 3, startEvent: "START", chosen: { groups: {}, parameters: {} }, handoff: null, head: 10, commands: START, marks: [], layers: [] });
  assert.equal(s.trial, null);
  assert.ok(s.calls.includes("suspend"), "a paused session stays suspended");
});
