// Undo and redo: whatever changes the log's course can be taken back, to
// the log as it stood and the moment it was changed.
import test from "node:test";
import assert from "node:assert/strict";
import { fromSeconds as S } from "../../../src/music-logic/engine/engine.ts";
import { setState } from "../../helpers/music-fixtures.js";
import { ids, near, setup } from "../../helpers/music-session-setup.js";

const can = (c) => [c.snapshot().canUndo, c.snapshot().canRedo];
const position = (c) => c.snapshot().current.position;

test("a pick is undone to the moment it was made, and redone", async () => {
  const { c, run } = await setup();
  assert.deepEqual(can(c), [false, false]);
  run(1.5);
  c.choose(0, "G=B");
  run(5);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  assert.deepEqual(can(c), [true, false]);
  c.undo();
  assert.deepEqual(ids(c), ["a1"], "the piece it led to is gone");
  assert.equal(c.sync.groups.G, "A");
  assert.equal(c.phase, "playing", "still playing");
  near(position(c), 1.45, "from where the pick was made", 0.06);
  assert.equal(c.snapshot().entries[0].selected, "continue");
  assert.deepEqual(can(c), [false, true]);
  run(7);
  assert.deepEqual(ids(c), ["a1"], "and the music goes on as if it had not been");
  c.redo();
  assert.deepEqual(ids(c), ["a1", "b1"]);
  assert.equal(c.sync.groups.G, "B");
  assert.deepEqual(can(c), [true, false]);
});

test("game input changes are undone one by one, a slider drag as one", async () => {
  const { c, run } = await setup();
  run(1);
  c.setCondition("H", "X");
  run(2);
  c.setCondition("G", "C");
  const drag = {};
  for (const v of [1, 2, 3]) c.setParameter("level", v, drag);
  assert.equal(c.sync.parameters.level, 3);
  c.undo();
  assert.equal(c.sync.parameters.level, undefined, "the whole drag");
  assert.equal(c.sync.groups.G, "C");
  c.undo();
  assert.deepEqual([c.sync.groups.G, c.sync.groups.H], ["A", "X"]);
  c.undo();
  assert.equal(c.sync.groups.H, undefined);
  assert.equal(c.snapshot().canUndo, false);
  c.redo();
  c.redo();
  assert.deepEqual([c.sync.groups.G, c.sync.groups.H], ["C", "X"]);
});

test("an input edit undone takes back the inputs set with it, which a reset goes back to", async () => {
  const { c, run } = await setup();
  run(1);
  c.setCondition("H", "X");
  const drag = {};
  for (const v of [1, 2]) c.setParameter("level", v, drag);
  assert.deepEqual([c.chosen.groups.H, c.chosen.parameters.level], ["X", 2]);
  c.undo();
  assert.deepEqual([c.chosen.groups.H, c.chosen.parameters.level], ["X", undefined], "the drag's value with the drag");
  c.undo();
  assert.equal(c.chosen.groups.H, undefined, "and the edit's with the edit");
  c.redo();
  assert.equal(c.chosen.groups.H, "X");
  c.reset();
  assert.equal(c.sync.groups.H, "X", "a reset goes back to the inputs as they stand");
});

test("a new change after an undo drops what could have been redone", async () => {
  const { c, run } = await setup();
  run(1);
  c.setCondition("G", "C");
  c.undo();
  assert.equal(c.snapshot().canRedo, true);
  c.setCondition("G", "D");
  assert.equal(c.snapshot().canRedo, false);
  c.redo();
  assert.equal(c.sync.groups.G, "D");
});

test("undo while paused stays paused, and takes back a change still held back", async () => {
  const { c, run } = await setup();
  run(1.5);
  await c.pause();
  c.choose(0, "G=B", "last");
  assert.equal(c.snapshot().entries[0].waiting, true);
  c.undo();
  assert.equal(c.phase, "paused");
  assert.equal(c.snapshot().entries[0].waiting, false);
  assert.equal(c.snapshot().entries[0].selected, "continue");
  c.setInputTiming("last");
  c.setCondition("H", "X");
  assert.equal(c.queued.diff.groups.H, "X", "held back for the last decision point");
  c.undo();
  assert.equal(c.queued, null);
  assert.equal(c.effective().groups.H, undefined);
  await c.playPause();
  run(12);
  assert.deepEqual(ids(c), ["a1", "a2"], "nothing that was undone happens");
});

test("a step that changed nothing is passed over", async () => {
  const { c, run } = await setup();
  run(1);
  c.setCondition("G", "C");
  c.choose(0, "continue"); // from the default to a pick of the same thing
  c.choose(0, "continue"); // picked already: no change
  assert.equal(c.snapshot().entries[0].isDefault, false);
  c.undo();
  assert.equal(c.snapshot().entries[0].isDefault, true, "one undo reaches the pick");
  assert.equal(c.sync.groups.G, "C");
  c.undo();
  assert.equal(c.sync.groups.G, "A", "and the next the change before it");
});

test("Reset and Load Log can be undone", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.choose(0, "G=B");
  run(5);
  const saved = c.saveLog();
  c.reset();
  assert.equal(c.phase, "setup");
  assert.equal(c.snapshot().canUndo, true);
  c.undo();
  assert.equal(c.phase, "paused");
  assert.deepEqual(ids(c), ["a1", "b1"], "the log is back");
  c.undo();
  assert.deepEqual(ids(c), ["a1"]);
  c.loadLog(saved);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  c.undo();
  assert.deepEqual(ids(c), ["a1"], "loading a file is one step too");
});

test("a Reset undone can be redone, back to the setup it left", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.choose(0, "G=B");
  run(5);
  c.reset();
  c.setCondition("H", "X"); // in setup: no step of its own
  c.undo();
  assert.equal(c.phase, "paused");
  assert.deepEqual(can(c), [true, true]);
  c.redo();
  assert.equal(c.phase, "setup");
  assert.equal(c.timeline, null);
  assert.equal(c.chosen.groups.H, "X", "the inputs set there");
  assert.equal(c.sync.groups.H, "X");
  assert.deepEqual(can(c), [true, false]);
  c.undo();
  assert.deepEqual(ids(c), ["a1", "b1"]);
});

test("a log that does not load leaves undo and redo as they were", async () => {
  const { c, run } = await setup();
  run(1);
  c.choose(0, "G=B");
  run(2);
  const bad = JSON.parse(c.saveLog());
  bad.marks = [{ at: bad.head, entry: 0, id: "nonexistent" }];
  c.undo();
  const stacks = () => [c.undos.length, c.redos.length];
  assert.deepEqual(stacks(), [0, 1]);
  assert.throws(() => c.loadLog(JSON.stringify(bad)), /Invalid or incompatible/);
  assert.deepEqual(stacks(), [0, 1]);
  // Nor does an undo or redo to a state whose log no longer replays.
  const was = c.redos[0].log;
  c.redos[0].log = JSON.stringify(bad);
  c.redo();
  assert.deepEqual(stacks(), [0, 1], "the step is not lost");
  assert.equal(c.redos[0].log, JSON.stringify(bad));
  c.redos[0].log = was;
  c.redo();
  assert.deepEqual(stacks(), [1, 0]);
  assert.equal(c.sync.groups.G, "B");
});

test("a slider drag that goes on after an undo is a step of its own", async () => {
  const { c, run } = await setup();
  run(1);
  const drag = {};
  c.setParameter("lvl", 5, drag);
  run(1.2);
  c.undo();
  run(1.4);
  c.setParameter("lvl", 7, drag);
  assert.deepEqual(can(c), [true, false], "what could have been redone is gone");
  c.undo();
  assert.equal(c.sync.parameters.lvl, undefined);
  c.redo();
  assert.equal(c.sync.parameters.lvl, 7);
});

test("starting again starts a new history", async () => {
  const { c, run } = await setup();
  run(1);
  c.setCondition("G", "C");
  c.reset();
  await c.begin();
  assert.deepEqual(can(c), [false, false]);
});

test("redo brings back a pick still held back", async () => {
  const { c, run } = await setup();
  run(1.5);
  await c.pause();
  c.choose(0, "G=B", "last");
  c.undo();
  assert.equal(c.snapshot().entries[0].waiting, false);
  c.redo();
  assert.equal(c.snapshot().entries[0].waiting, true, "held back again");
  assert.equal(c.snapshot().entries[0].selected, "G=B");
  assert.deepEqual(can(c), [true, false]);
  await c.playPause();
  run(12);
  assert.deepEqual(ids(c), ["a1", "b1"], "and made at its decision point");
});

test("redo brings back game input changes still held back", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.setInputTiming("last");
  c.setCondition("H", "X");
  c.undo();
  assert.equal(c.effective().groups.H, undefined);
  c.redo();
  assert.equal(c.effective().groups.H, "X", "held back again");
  assert.equal(c.sync.groups.H, undefined, "not made yet");
});

test("undo during start-up keeps the start settings still to be kept", async () => {
  const late = (w) => {
    w.nodes.s5 = setState("G", "A", 900);
    w.nodes.START.actions.push("s5");
  };
  const { c, run } = await setup(late, { before: (s) => s.setCondition("G", "B") });
  run(0.5);
  c.setCondition("H", "X");
  c.undo();
  run(3);
  assert.equal(c.sync.groups.G, "B", "the start-up timer's value is answered");
  assert.deepEqual(
    c.timeline.commands.filter((x) => x.by === "keep").map((x) => x.at),
    [S(0.9) + 1],
  );
});