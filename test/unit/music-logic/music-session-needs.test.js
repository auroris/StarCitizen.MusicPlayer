// Which of the listener's events the music depends on (music-session-needs.js):
// the `required` mark on their history lines, derived as the log is written,
// and the same however the log is rebuilt.
import test from "node:test";
import assert from "node:assert/strict";
import { world } from "../../helpers/music-fixtures.js";
import { finishWorld, ids, setup } from "../../helpers/music-session-setup.js";

const lines = (c, kind) => c.entries.flatMap((e) => e.history).filter((l) => !kind || l.kind === kind);
const inputs = (c, input) => lines(c, "input").filter((l) => l.input === input);
const line = (c, input) => inputs(c, input)[0];
const picked = (c, option) => lines(c, "pick").find((l) => l.option === option);
// Every listener's line with its mark, as the view gets them.
const marks = (c) => lines(c).filter((l) => l.kind === "input" || l.kind === "pick").map((l) => [l.text, l.required ?? null]);
// The level parameter drives the situation (G): 50 and up is Battle.
const driven = (w) => (w.settings.switchGroups = { G: { parameter: "lvl", points: [[0, "A"], [50, "B"]] } });

test("an input that plans a move of the music is required, open until the move is made, then locked", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.setCondition("G", "B");
  assert.equal(line(c, "G").required, "open");
  run(2);
  c.setCondition("U", "x"); // the mix alone
  c.setParameter("lvl", 5); // a game level that drives no switch
  assert.deepEqual([line(c, "U").required, line(c, "lvl").required], [undefined, undefined]);
  run(5);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  assert.equal(line(c, "G").required, "locked");
  assert.deepEqual([line(c, "U").required, line(c, "lvl").required], [undefined, undefined]);
});

test("a pick that plans a move is required the same way", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.choose(0, "G=B");
  assert.equal(picked(c, "G=B").required, "open");
  run(5);
  assert.equal(picked(c, "G=B").required, "locked");
});

test("a pick whose move another pick replaced before it was made is no longer required", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.choose(0, "G=C"); // planned for a1's exit cue, at 9 s
  assert.equal(picked(c, "G=C").required, "open");
  run(2);
  c.choose(0, "G=B"); // the next bar, before that
  assert.equal(picked(c, "G=C").required, undefined, "the listener changed their mind");
  assert.equal(picked(c, "G=B").required, "open");
  run(5);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  assert.deepEqual([picked(c, "G=C").required, picked(c, "G=B").required], [undefined, "locked"]);
});

test("a change taken back before its move is made: the first is not required, the second is", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.setCondition("G", "C");
  run(2);
  c.setCondition("G", "A"); // back where the music is: the move is given up
  const [up, down] = inputs(c, "G");
  assert.deepEqual([up.required, down.required], [undefined, "open"]);
  run(5);
  assert.deepEqual(ids(c), ["a1"]);
  assert.deepEqual([up.required, down.required], [undefined, "open"]);
});

test("a piece entered through a switch a parameter drives locks the change of that parameter", async () => {
  const { c, run } = await setup(driven);
  run(1.5);
  c.setParameter("lvl", 80);
  run(5);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  assert.equal(line(c, "lvl").required, "locked");
});

test("a write that leaves what the music reads as it was is not what the music depends on", async () => {
  const { c, run } = await setup(driven);
  run(1.5);
  c.setParameter("lvl", 80);
  run(2);
  c.setParameter("lvl", 90); // still Battle
  run(13); // b1 enters again, and again
  assert.ok(ids(c).filter((x) => x === "b1").length > 1);
  const [first, second] = inputs(c, "lvl");
  assert.deepEqual([first.required, second.required], ["locked", undefined]);
});

test("the game's logic is followed back to the listener: an input a logic piece's cue depends on is locked", async () => {
  const { c, run } = await setup(undefined, world(103));
  run(1);
  c.setCondition("I", "High"); // CTRL moves to PH, whose cue sets G=B for the music
  assert.equal(line(c, "I").required, undefined, "the music lane plans nothing then");
  run(3.2);
  assert.equal(c.sync.groups[103], "B", "the cue has set the situation");
  run(6);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  assert.equal(line(c, "I").required, "locked");
  assert.ok(lines(c, "game").some((l) => l.input === 103), "the game's line, which has no ×");
});

test("start-up settings are never marked, nor anything when the listener did nothing", async () => {
  const { c, run } = await setup();
  run(14);
  assert.ok(c.entries.length >= 2);
  assert.deepEqual(marks(c), []);
  assert.deepEqual(c.record.required(c.marks), []);
  assert.deepEqual(JSON.parse(c.saveLog()).required, []);
});

test("Finish is required while it stands; so is the Continue that gave it up", async () => {
  const { c, run } = await setup(undefined, finishWorld());
  run(1);
  c.choose(0, "finish");
  assert.equal(picked(c, "finish").required, "open");
  run(2);
  c.choose(0, "continue");
  assert.deepEqual([picked(c, "finish").required, picked(c, "continue").required], [undefined, "open"]);
  run(8);
  c.choose(1, "continue"); // nothing given up
  assert.equal(lines(c, "pick").filter((l) => l.option === "continue")[1].required, undefined);
});

// A log with every kind of mark: an input locked through the game's logic,
// one not required, a pick whose move is still to be made.
async function busy() {
  const s = await setup();
  const { c, run } = s;
  run(0.5);
  c.setCondition("I", "High");
  run(2.5);
  c.setCondition("U", "x");
  run(3);
  c.choose(c.index, "G=C"); // at b1's exit cue
  run(4);
  return s;
}

test("the marks are the same however the log is rebuilt: re-simulated, saved and loaded, sought, undone", async () => {
  const { c, run } = await busy();
  const was = marks(c);
  assert.ok(was.some(([, r]) => r === "locked") && was.some(([, r]) => r === "open") && was.some(([, r]) => r === null), JSON.stringify(was));
  const again = c.derive(c.timeline.commands, c.marks, c.head);
  assert.deepEqual(again.record.entries.flatMap((e) => e.history).filter((l) => l.required).map((l) => [l.text, l.required]), was.filter(([, r]) => r));
  const file = c.saveLog();
  c.loadLog(file);
  assert.deepEqual(marks(c), was, "loaded");
  assert.equal(c.saveLog(), file);
  c.seek(0, 1);
  c.seek(1, 0.5);
  assert.deepEqual(marks(c), was, "sought");
  c.setCondition("V", "y"); // a branch where the log ends
  run(7);
  c.undo();
  assert.deepEqual(marks(c), was, "undone");
  c.redo();
  assert.deepEqual(marks(c).slice(0, was.length), was, "redone");
});

test("after a removal the marks are those of the log without the event", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.choose(0, "G=C");
  run(2);
  c.choose(0, "G=B");
  run(2.5);
  assert.equal(picked(c, "G=C").required, undefined);
  c.remove(picked(c, "G=B"));
  assert.equal(picked(c, "G=C").required, "open", "its move stands again, still to be made");
});

test("a saved log lists the required events by their place in it; loading derives them again", async () => {
  const { c } = await busy();
  const data = JSON.parse(c.saveLog());
  assert.ok(data.required.length > 0);
  const listed = data.required.map((x) => x.command ?? "m" + x.mark);
  for (const x of data.required) {
    if (x.mark != null) continue;
    const command = data.commands[x.command];
    assert.ok(command.by === "input" || command.by === "pick", JSON.stringify(x));
    assert.equal(x.input === undefined, command.by === "pick");
  }
  const I = data.commands.findIndex((x) => x.by === "input" && x.groups?.I);
  assert.deepEqual(data.required.find((x) => x.command === I), { command: I, input: "I", as: "locked" });
  const U = data.commands.findIndex((x) => x.by === "input" && x.groups?.U);
  assert.ok(!listed.includes(U), "a change to the mix is not listed");
  // What the file says is ignored: what the music depends on is derived.
  const was = marks(c);
  c.loadLog(JSON.stringify({ ...data, required: [{ command: U, input: "U", as: "locked" }] }));
  assert.deepEqual(marks(c), was);
  const { required, ...without } = data;
  c.loadLog(JSON.stringify(without));
  assert.deepEqual(marks(c), was, "a log without them loads");
  assert.deepEqual(JSON.parse(c.saveLog()).required, required);
});
