// Saved Music Logic logs (music-session-log.js): what is written, and every
// structural check readLog makes, against the shared fixture catalog.
import test from "node:test";
import assert from "node:assert/strict";
import { RATE, REVISION } from "../../../src/music-logic/engine/engine.ts";
import { INVALID } from "../../../src/music-logic/session/record.ts";
import { MAX_COMMANDS, MAX_MARKS, MAX_TEXT, MAX_TIME, logData, readLog, versionNote, writeLog } from "../../../src/music-logic/session/log.ts";
import { sw, world } from "../../helpers/music-fixtures.js";
import { setup } from "../../helpers/music-session-setup.js";

// readLog only looks at the session's nodes and start events.
const session = () => ({ nodes: world().nodes, starts: [{ id: "START" }, { id: "SET_B" }] });
const valid = () => ({
  version: 2,
  seed: 7,
  startEvent: "START",
  chosen: { groups: { G: "A" }, parameters: { level: 3 } },
  handoff: null,
  head: 2 * RATE,
  commands: [
    { type: "postEvent", event: "START", at: 0, by: "start" },
    { type: "setGameSync", groups: { G: "A" }, parameters: {}, at: 0, by: "start" },
  ],
  marks: [],
  carries: true,
  layers: [],
});
const read = (data) => readLog(JSON.stringify(data), session());
const rejects = (change, msg) => {
  const data = valid();
  change(data);
  assert.throws(() => read(data), { message: INVALID }, msg);
};
const accepts = (change, msg) => {
  const data = valid();
  change(data);
  assert.doesNotThrow(() => read(data), msg);
};
const withCommand = (command) => (d) => d.commands.push({ at: RATE, ...command });

test("the limits", () => {
  assert.deepEqual([MAX_TEXT, MAX_TIME, MAX_COMMANDS, MAX_MARKS], [32 * 1024 * 1024, 24 * 3600 * RATE, 100000, 100000]);
});

test("logData takes the session's fields and the layer counts entries kept", () => {
  const s = {
    seed: 9,
    startEvent: "START",
    chosen: { groups: {}, parameters: {} },
    handoff: { at: 10, entered: 20 },
    head: 30,
    timeline: { commands: [{ type: "stopAll", at: 0 }] },
    marks: [{ at: 5, entry: 0, id: "continue" }],
    entries: [{ index: 0, layers: { total: 2, audible: 1 } }, { index: 1 }, { index: 2, layers: { total: 3, audible: 3 } }],
  };
  assert.deepEqual(logData(s), {
    version: 2,
    seed: 9,
    startEvent: "START",
    chosen: s.chosen,
    handoff: s.handoff,
    head: 30,
    commands: s.timeline.commands,
    marks: s.marks,
    carries: true,
    layers: [[0, 2, 1], [2, 3, 3]],
  });
  assert.deepEqual(logData(s, []).commands, [], "commands can be given");
  assert.deepEqual(JSON.parse(writeLog(s)), logData(s));
});

test("a valid log reads back as it was written", () => {
  assert.deepEqual(read(valid()), valid());
});

test("a session's own log reads back", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.choose(0, "G=B");
  run(5);
  const text = writeLog(c);
  assert.deepEqual(readLog(text, c), logData(c));
});

test("numeric catalog inputs retain zero, clear explicitly and replay with their handoff", async () => {
  const event = 101, root = 102, group = 103, piece = 104, play = 105, parameter = 106;
  const { c, run } = await setup((w) => {
    const track = { id: 107, clips: [{ trackID: 0, sourceID: 108, eventID: 0, fPlayAt: 0, fSrcDuration: 10000 }] };
    w.nodes = {
      [event]: { type: "CAkEvent", actions: [play] },
      [play]: { type: "CAkActionPlay", action: { idExt: root } },
      [root]: sw([[group, "State"]], [[2, 0], [0, piece]]),
      [piece]: { type: "CAkMusicSegment", parent: [root] },
    };
    w.segments = new Map([[piece, { id: piece, durationMs: 10000, tracks: [track] }]]);
    w.media = { 108: { audio: "108.ogg" } };
  }, { events: [{ id: event, name: "Play_Global_Music" }] });
  run(1);
  assert.equal(c.entries[0].segmentId, piece);
  c.setCondition(group, 0);
  assert.equal(c.chosen.groups[group], 0);
  c.setParameter(parameter, 0);
  c.setParameter(parameter, 0.25);
  c.setCondition(group, null);
  assert.equal(c.chosen.groups[group], undefined);
  run(2);
  const saved = c.saveLog();
  const log = readLog(saved, c);
  assert.deepEqual(log.commands.filter(cmd => cmd.input).map(cmd => cmd.input[0]), [group, parameter, parameter, group]);
  assert.deepEqual(log.commands.at(-1).groups, { [group]: null });
  c.loadLog(saved);
  assert.deepEqual(readLog(c.saveLog(), c).commands, log.commands);
  log.handoff = { at: 0, entered: 0, segment: piece };
  assert.deepEqual(readLog(JSON.stringify(log), c).handoff, log.handoff);
  log.commands[0].event = String(event);
  assert.throws(() => readLog(JSON.stringify(log), c), { message: INVALID });
});

test("text that is not a string, too large or not JSON is refused with its own message", () => {
  assert.throws(() => readLog(null, session()));
  assert.throws(() => readLog(" ".repeat(MAX_TEXT + 1), session()), /too large/);
  assert.throws(() => readLog("{", session()), /not a JSON music log/);
});

test("a log names the game version it was recorded with, where the session knows one", () => {
  const s = { seed: 1, startEvent: "START", chosen: {}, handoff: null, head: 0, timeline: { commands: [] }, marks: [], entries: [] };
  assert.ok(!("gameVersion" in logData(s)), "unknown: left out");
  assert.equal(logData({ ...s, recorded: "LIVE / 4.10" }).gameVersion, "LIVE / 4.10");
  assert.deepEqual(Object.keys(logData({ ...s, recorded: "LIVE / 4.10" })).slice(0, 2), ["version", "gameVersion"]);
});

test("the game version of a log is never a reason to refuse it", () => {
  assert.equal(read({ ...valid(), gameVersion: "PTU / 5.0.203.55743" }).gameVersion, "PTU / 5.0.203.55743");
  assert.equal(read({ ...valid(), gameVersion: "  LIVE \n/  4.10 " }).gameVersion, "LIVE / 4.10", "one line");
  assert.equal(read({ ...valid(), gameVersion: "x".repeat(5000) }).gameVersion.length, 100, "of a length to show");
  // Anything that is not a label is as good as none.
  for (const odd of [undefined, null, "", "   ", 7, true, ["LIVE"], { channel: "LIVE" }])
    assert.ok(!("gameVersion" in read({ ...valid(), gameVersion: odd })), JSON.stringify(odd) ?? "absent");
});

test("a note is due only when the log is from another known game version", () => {
  assert.equal(versionNote("LIVE / 4.10", "PTU / 5.0"), "for other game version LIVE / 4.10");
  for (const [recorded, here] of [["PTU / 5.0", "PTU / 5.0"], [null, "PTU / 5.0"], ["LIVE / 4.10", ""], [null, ""]])
    assert.equal(versionNote(recorded, here), "");
});

test("a log names the engine rules it was recorded by, where the session knows them", () => {
  const s = { seed: 1, startEvent: "START", chosen: {}, handoff: null, head: 0, timeline: { commands: [] }, marks: [], entries: [] };
  assert.ok(!("engine" in logData(s)), "unknown: left out");
  assert.equal(logData({ ...s, rules: REVISION }).engine, REVISION);
  assert.deepEqual(Object.keys(logData({ ...s, recorded: "LIVE / 4.10", rules: 3 })).slice(0, 3), ["version", "gameVersion", "engine"]);
});

test("the engine rules of a log are never a reason to refuse it", () => {
  assert.equal(read({ ...valid(), engine: 1 }).engine, 1);
  assert.equal(read({ ...valid(), engine: 99 }).engine, 99, "rules newer than these");
  for (const odd of [undefined, null, 0, -1, 1.5, "1", true, [1], { revision: 1 }, Number.MAX_VALUE])
    assert.ok(!("engine" in read({ ...valid(), engine: odd })), JSON.stringify(odd) ?? "absent");
});

test("a note is due when the log was recorded by other engine rules, or predates them", () => {
  assert.equal(versionNote(null, "PTU / 5.0", REVISION), "");
  assert.equal(versionNote("PTU / 5.0", "PTU / 5.0", REVISION + 1), "for other engine rules");
  assert.equal(versionNote(null, "", null), "for other engine rules", "a log without them predates them");
  assert.equal(versionNote("LIVE / 4.10", "PTU / 5.0", REVISION), "for other game version LIVE / 4.10");
  assert.equal(versionNote("LIVE / 4.10", "PTU / 5.0", null), "for other game version LIVE / 4.10 and engine rules");
});

test("a handoff may name its piece; one this music data does not have is dropped", () => {
  const s = { ...session(), segments: world().segments },
    handoff = (segment) => readLog(JSON.stringify({ ...valid(), handoff: { at: RATE, entered: 2 * RATE, segment } }), s).handoff;
  assert.deepEqual(handoff("a2"), { at: RATE, entered: 2 * RATE, segment: "a2" });
  for (const odd of [undefined, null, "", "nowhere", "PA", 7, ["a2"]])
    assert.deepEqual(handoff(odd), { at: RATE, entered: 2 * RATE }, JSON.stringify(odd) ?? "absent");
});

test("a version 1 log is refused as from an earlier player", () => {
  const data = { ...valid(), version: 1 };
  assert.throws(() => read(data), /earlier version of the player/);
});

test("the top-level fields are checked", () => {
  for (const [change, msg] of [
    [(d) => (d.version = 3), "version"],
    [(d) => delete d.version, "no version"],
    [(d) => (d.seed = -1), "negative seed"],
    [(d) => (d.seed = 1.5), "fractional seed"],
    [(d) => (d.seed = 0x100000000), "seed beyond 32 bits"],
    [(d) => (d.startEvent = "SET_X"), "an unknown start event"],
    [(d) => (d.chosen = null), "no chosen"],
    [(d) => (d.chosen.groups.G = 1), "a group value that is not a string"],
    [(d) => (d.chosen.parameters.level = "3"), "a parameter value that is not a number"],
    [(d) => delete d.chosen.parameters, "chosen without parameters"],
    [(d) => (d.head = -1), "negative head"],
    [(d) => (d.head = MAX_TIME + 1), "head beyond the longest log"],
    [(d) => (d.commands = []), "no commands"],
    [(d) => (d.commands = {}), "commands not a list"],
    [(d) => (d.marks = null), "marks not a list"],
    [(d) => (d.layers = null), "layers not a list"],
    [(d) => (d.layers = [[0, 1]]), "a layer count of two numbers"],
    [(d) => (d.layers = [[0, 1, -1]]), "a negative layer count"],
  ])
    rejects(change, msg);
});

test("unknown top-level fields are tolerated", () => {
  accepts((d) => (d.comment = "saved by hand"));
});

test("the seed may be zero or the largest 32-bit value", () => {
  accepts((d) => (d.seed = 0));
  accepts((d) => (d.seed = 0xffffffff));
});

test("a handoff's times must be times within the log", () => {
  accepts((d) => (d.handoff = { at: RATE, entered: 2 * RATE }));
  for (const [handoff, msg] of [
    [{ at: RATE }, "no entered"],
    [{ at: -1, entered: 0 }, "negative"],
    [{ at: 0, entered: 2 * RATE + 1 }, "entered after the head"],
    [{ at: 2 * RATE + 1, entered: 0 }, "at after the head"],
    [[0, 0], "not an object"],
  ])
    rejects((d) => (d.handoff = handoff), msg);
});

test("each command type takes its own fields", () => {
  for (const command of [
    { type: "postEvent", event: "SET_B" },
    { type: "setState", group: "G", value: "B" },
    { type: "setState", group: "G", value: null },
    { type: "setSwitch", group: "I", value: "High" },
    { type: "setParameter", parameter: "p", value: 5, transitionMs: 100, curve: "Linear", bypass: false },
    { type: "setParameter", parameter: "p", value: null },
    { type: "resetParameter", parameter: "p", transitionMs: 0 },
    { type: "setGameSync", groups: { G: "B", H: null }, parameters: { p: 1, q: null } },
    { type: "setGameSync" },
    { type: "postTrigger", trigger: "t" },
    { type: "stopLane", root: "MUSIC", transitionMs: 500, curve: "Linear" },
    { type: "stopAll" },
    { type: "setGameSync", groups: { G: "B" }, by: "input", input: ["G"], gesture: 2 },
    { type: "setGameSync", groups: { G: "B" }, by: "pick", entry: 0, option: "G=B" },
    { type: "setState", group: "G", value: "B", by: "game" },
    { type: "setGameSync", groups: { G: "A" }, by: "keep" },
  ])
    accepts(withCommand(command), JSON.stringify(command));
});

test("a command of the wrong shape is refused", () => {
  for (const command of [
    { type: "playSound" },
    { type: "postEvent", event: "MUSIC" },
    { type: "postEvent", event: "nowhere" },
    { type: "setState", group: 1, value: "B" },
    { type: "setState", group: "G", value: 2 },
    { type: "setSwitch", group: "I" },
    { type: "setParameter", parameter: "p", value: "5" },
    { type: "setParameter", parameter: "p", value: true },
    { type: "resetParameter" },
    { type: "setGameSync", groups: { G: 1 } },
    { type: "setGameSync", parameters: { p: "x" } },
    { type: "setGameSync", groups: [] },
    { type: "postTrigger", trigger: 3 },
    { type: "stopLane", root: "nowhere" },
    { type: "postEvent", event: "SET_B", group: "G" },
    { type: "stopAll", event: "SET_B" },
    { type: "setParameter", parameter: "p", value: 1, transitionMs: -1 },
    { type: "setParameter", parameter: "p", value: 1, transitionMs: (MAX_TIME / RATE) * 1000 + 1 },
    { type: "setParameter", parameter: "p", value: 1, curve: 1 },
    { type: "setParameter", parameter: "p", value: 1, bypass: "yes" },
    { type: "stopAll", by: "someone" },
    { type: "stopAll", input: "G" },
    { type: "stopAll", input: [1] },
    { type: "stopAll", gesture: -1 },
    { type: "stopAll", entry: 0.5 },
    { type: "stopAll", option: 1 },
  ])
    rejects(withCommand(command), JSON.stringify(command));
  rejects((d) => d.commands.push(null), "null");
  rejects((d) => d.commands.push([]), "an array");
  rejects((d) => d.commands.push({ type: "stopAll" }), "no time");
  rejects((d) => d.commands.push({ type: "stopAll", at: -1 }), "a negative time");
  rejects((d) => d.commands.push({ type: "stopAll", at: 0.5 }), "a fractional time");
});

test("the longest transition allowed is the longest log", () => {
  accepts(withCommand({ type: "stopAll", transitionMs: (MAX_TIME / RATE) * 1000 }));
});

test("marks must be well formed", () => {
  accepts((d) => (d.marks = [{ at: RATE, entry: 0, id: "continue", resume: true }]));
  for (const [mark, msg] of [
    [null, "null"],
    [{ entry: 0, id: "continue" }, "no time"],
    [{ at: 0, id: "continue" }, "no entry"],
    [{ at: 0, entry: -1, id: "continue" }, "a negative entry"],
    [{ at: 0, entry: 0, id: 3 }, "an id that is not a string"],
    [{ at: 0, entry: 0, id: "continue", resume: 1 }, "resume not a boolean"],
    [{ at: 0, entry: 0, id: "continue", carried: 1 }, "carried not true"],
    [{ at: 0, entry: 0, id: "continue", carried: false }, "carried false (left out instead)"],
    [{ at: 0, entry: 0, id: "finish", carried: true }, "a carried mark that is not a Continue"],
  ])
    rejects((d) => (d.marks = [mark]), msg);
  accepts((d) => (d.marks = [{ at: RATE, entry: 0, id: "continue", carried: true }]));
  rejects((d) => (d.carries = 1), "carries not a boolean");
});

test("a log from before carried Continues were marked has them told by time, as then", () => {
  const input = { type: "setGameSync", groups: { U: "x" }, at: RATE, by: "input", input: ["U"] };
  const marks = [
    { at: RATE / 2, entry: 0, id: "finish" },
    { at: RATE, entry: 0, id: "continue" }, // with the input change: carried
    { at: RATE, entry: 0, id: "finish" },
    { at: 1.5 * RATE, entry: 0, id: "continue" }, // no input change then
    { at: 1.5 * RATE, entry: 1, id: "continue" }, // no Finish before it
  ];
  const old = { ...valid(), commands: [...valid().commands, input], marks: structuredClone(marks) };
  delete old.carries;
  const got = read(old);
  assert.deepEqual(got.marks.map((m) => !!m.carried), [false, true, false, false, false]);
  assert.equal(got.carries, true);
  // A log that marks them is taken at its word.
  const now = { ...valid(), commands: [...valid().commands, input], marks: structuredClone(marks) };
  assert.deepEqual(read(now).marks.map((m) => !!m.carried), [false, false, false, false, false]);
});

test("a carried Continue names its change by its place in the commands; a place that is none is dropped, never refused", () => {
  const input = { type: "setGameSync", groups: { U: "x" }, at: RATE, by: "input", input: ["U"] };
  const log = (command) => ({ ...valid(), commands: [...valid().commands, input], marks: [{ at: RATE, entry: 0, id: "continue", carried: true, command }] });
  assert.equal(read(log(2)).marks[0].command, 2);
  for (const bad of [3, -1, 1.5, "2", null]) assert.equal(Object.hasOwn(read(log(bad)).marks[0], "command"), false, String(bad));
  const uncarried = log(2);
  delete uncarried.marks[0].carried;
  assert.equal(Object.hasOwn(read(uncarried).marks[0], "command"), false, "only a carried Continue names one");
});

test("commands and marks are in time order, start with the start, and end by the head", () => {
  rejects((d) => (d.commands[0].at = 1), "the first command not at zero");
  rejects((d) => delete d.commands[0].by, "the first command not the start's");
  rejects((d) => (d.commands[0].by = "game"), "the first command the game's");
  rejects((d) => d.commands.push({ type: "stopAll", at: RATE }, { type: "stopAll", at: RATE - 1 }), "commands out of order");
  accepts((d) => d.commands.push({ type: "stopAll", at: RATE }, { type: "stopAll", at: RATE }), "the same time twice");
  rejects((d) => d.commands.push({ type: "stopAll", at: 2 * RATE + 1 }), "a command after the head");
  accepts((d) => d.commands.push({ type: "stopAll", at: 2 * RATE }), "a command at the head");
  rejects(
    (d) => (d.marks = [{ at: 2, entry: 0, id: "a" }, { at: 1, entry: 0, id: "b" }]),
    "marks out of order",
  );
  rejects((d) => (d.marks = [{ at: 2 * RATE + 1, entry: 0, id: "a" }]), "a mark after the head");
});

test("a log lists what the music depends on, as its record gives it", () => {
  const s = { seed: 1, startEvent: "START", chosen: {}, handoff: null, head: 0, timeline: { commands: [] }, marks: [{ at: 0, entry: 0, id: "finish" }], entries: [] };
  assert.ok(!("required" in logData(s)), "no record, no list");
  const required = [{ command: 2, input: "G", as: "locked" }, { mark: 0, as: "open" }];
  const record = { required: (marks) => (assert.equal(marks, s.marks), required) };
  assert.deepEqual(logData({ ...s, record }).required, required);
  assert.deepEqual(Object.keys(logData({ ...s, record })).at(-1), "required", "after what a player that predates it reads");
});

test("the list of what the music depends on is read, never a reason to refuse a log", () => {
  const listed = (required) => read({ ...valid(), marks: [{ at: 0, entry: 0, id: "finish" }], required }).required;
  const fine = [{ command: 1, input: "G", as: "locked" }, { command: 1, as: "open" }, { mark: 0, as: "open" }];
  assert.deepEqual(listed(fine), fine);
  assert.deepEqual(listed([]), []);
  for (const odd of [
    null, "all", {}, [null], [{ command: 1 }], [{ command: 1, as: "maybe" }], [{ command: 2, as: "open" }], [{ command: -1, as: "open" }],
    [{ mark: 1, as: "open" }], [{ mark: 0, input: "G", as: "open" }], [{ command: 1, mark: 0, as: "open" }], [{ command: 1, input: 3, as: "open" }],
  ])
    assert.ok(!("required" in read({ ...valid(), marks: [{ at: 0, entry: 0, id: "finish" }], required: odd })), JSON.stringify(odd));
  assert.ok(!("required" in read(valid())), "a log without it");
});

test("readLog does not check that marks' entries or layers' indices exist", () => {
  // Loading re-simulates; Record.mark refuses a pick for an entry that is not there.
  accepts((d) => (d.marks = [{ at: 0, entry: 99, id: "nowhere" }]));
  accepts((d) => (d.layers = [[99, 1, 1]]));
});
