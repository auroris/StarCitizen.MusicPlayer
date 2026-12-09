// Taking one of the listener's events (an input change, a pick) out of the
// log: the trial replay that says whether the music changes, and the removal.
import test from "node:test";
import assert from "node:assert/strict";
import { fromSeconds as S } from "../../../src/music-logic/engine/engine.ts";
import { rule } from "../../helpers/music-fixtures.js";
import { finishWorld, ids, setup } from "../../helpers/music-session-setup.js";

const lines = (c, kind) => c.entries.flatMap((e) => e.history).filter((l) => !kind || l.kind === kind);
const line = (c, input) => lines(c, "input").find((l) => l.input === input);
const by = (c, who) => c.timeline.commands.filter((x) => x.by === who);
// Everything the listener could lose: the log, the playhead, the undo steps.
const state = (c) => JSON.stringify([c.saveLog(), c.timeline.time, c.undos.length, c.redos.length, c.phase, c.schedule.saved()]);

test("a change that only alters the mix is not substantial and goes at once", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.setCondition("U", "x");
  run(4);
  const trial = c.removal(line(c, "U"));
  assert.deepEqual([trial.substantial, trial.dropped, trial.at], [false, 0, S(1.5)]);
  assert.equal(trial.label, "Group U None → Value x");
  const done = c.remove(line(c, "U"));
  assert.deepEqual(done, { label: "Group U None → Value x", dropped: 0 });
  assert.equal(by(c, "input").length, 0);
  assert.equal(c.sync.groups.U, undefined);
  assert.equal(c.timeline.time, S(1.5), "the playhead at the change's time");
  assert.deepEqual(ids(c), ["a1"]);
  assert.equal(lines(c, "input").length, 0);
});

test("an input that moved the music is substantial, and says how", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.setCondition("G", "B");
  run(5);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  const trial = c.removal(line(c, "G"));
  assert.equal(trial.substantial, true);
  assert.match(trial.note, /^The music stays on .+ instead of moving to .+ at 0:03\.\d\.$/);
  assert.match(trial.note, new RegExp(c.entries[1].name.replace(/[·()]/g, ".")));
  c.remove(line(c, "G"));
  assert.deepEqual(ids(c), ["a1"]);
  assert.equal(c.sync.groups.G, "A");
});

test("the trial leaves the session as it was, and is worked out once per log", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.setCondition("G", "B");
  run(5);
  const before = state(c),
    memo = c.memo;
  const trial = c.removal(line(c, "G"));
  assert.equal(state(c), before);
  assert.equal(c.memo, memo, "the prediction caches are left alone");
  assert.equal(c.removal(line(c, "G")), trial, "kept while the log stands");
  assert.equal(c.removal({ kind: "game", input: "G" }), null, "the game's lines cannot be removed");
  assert.equal(c.removal({ ...line(c, "G"), commands: [0], input: "nothing" }), null, "nor a line that names no change of the listener's");
  run(6);
  assert.notEqual(c.removal(line(c, "G")), trial, "worked out again as the log goes on");
});

test("removing one input of a change made with others leaves the others", async () => {
  const { c, run } = await setup();
  c.setInputTiming("last");
  run(1.5);
  c.setCondition("U", "x");
  c.setCondition("V", "y");
  c.setInputTiming("now"); // made at once, as one command
  run(3);
  const [made] = by(c, "input");
  assert.deepEqual([made.input, Object.keys(made.groups)], [["U", "V"], ["U", "V"]]);
  assert.deepEqual(line(c, "U").commands, line(c, "V").commands);
  c.remove(line(c, "U"));
  const [left] = by(c, "input");
  assert.deepEqual([left.input, left.groups, left.at], [["V"], { V: "y" }, S(1.5)]);
  assert.deepEqual([c.sync.groups.U, c.sync.groups.V], [undefined, "y"]);
  assert.deepEqual(lines(c, "input").map((l) => l.input), ["V"]);
});

test("removing a drag removes every command of it, the one it did not show too", async () => {
  const { c, run } = await setup();
  run(1);
  const gesture = {};
  c.setParameter("lvl", 0.001, gesture); // shows as 0: no line of its own
  run(1.2);
  c.setParameter("lvl", 5, gesture);
  run(1.4);
  c.setParameter("lvl", 7, gesture);
  run(2);
  const drag = line(c, "lvl");
  assert.equal(by(c, "input").length, 3);
  assert.equal(drag.commands.length, 2, "the line lists what it showed");
  assert.equal(c.removal(drag).substantial, false);
  assert.equal(c.removal(drag).at, S(1), "from the drag's first command");
  c.remove(drag);
  assert.equal(by(c, "input").length, 0);
  assert.equal(c.timeline.time, S(1));
});

test("later input changes keep their times", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.setCondition("G", "B");
  run(2);
  c.setCondition("U", "x");
  run(5);
  c.remove(line(c, "G"));
  const [left] = by(c, "input");
  assert.deepEqual([left.groups, left.at], [{ U: "x" }, S(2)]);
});

test("a later pick that no longer fits cuts the log there and is counted", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.setCondition("G", "B");
  run(5);
  c.choose(1, "G=C"); // on b1, which the change led to
  run(5.5);
  c.setCondition("U", "x"); // logged after the pick: it goes with it
  run(6);
  const trial = c.removal(line(c, "G"));
  assert.deepEqual([trial.substantial, trial.dropped], [true, 1]);
  assert.match(trial.note, /^The music stays on/);
  assert.deepEqual(c.remove(line(c, "G")).dropped, 1);
  assert.deepEqual([by(c, "input").length, by(c, "pick").length, c.marks.length], [0, 0, 0]);
  assert.equal(c.head, S(5), "the log ends where the pick was");
  assert.equal(c.timeline.time, S(1.5));
});

test("a later pick on the same piece stays", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.setCondition("U", "x");
  run(2);
  c.choose(0, "G=B");
  run(5);
  const trial = c.removal(line(c, "U"));
  assert.deepEqual([trial.substantial, trial.dropped], [false, 0]);
  c.remove(line(c, "U"));
  assert.deepEqual([by(c, "pick").length, c.marks.length], [1, 1]);
  assert.deepEqual(ids(c), ["a1", "b1"]);
});

test("a pick line removes its command and its mark", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.choose(0, "G=B");
  run(5);
  const pick = lines(c, "pick")[0];
  assert.equal(c.removal(pick).substantial, true);
  assert.equal(c.removal(pick).label, "Situation: Battle");
  c.remove(pick);
  assert.deepEqual([by(c, "pick").length, c.marks.length], [0, 0]);
  assert.deepEqual(ids(c), ["a1"]);
  assert.equal(c.entries[0].picked, false);
});

test("in the log's last entry, what comes next as predicted decides", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.setCondition("G", "C"); // the rule to C waits for the exit cue
  run(3);
  assert.deepEqual(ids(c), ["a1"]);
  const trial = c.removal(line(c, "G"));
  assert.equal(trial.substantial, true);
  assert.match(trial.note, /then follows at 0:09\.\d instead of .+ at 0:09\.\d\.$/);
  // A change that leaves the prediction alone does not count.
  c.setCondition("U", "x");
  run(3.5);
  assert.equal(c.removal(line(c, "U")).substantial, false);
});

test("an input that gave up a Finish takes the Continue it logged with it", async () => {
  const { c, run } = await setup(undefined, finishWorld());
  run(1);
  c.choose(0, "finish");
  run(1.5);
  c.setCondition("G", "B");
  assert.deepEqual(c.marks.map((m) => m.id), ["finish", "continue"]);
  run(2);
  c.remove(line(c, "G"));
  assert.deepEqual(c.marks.map((m) => m.id), ["finish"]);
  assert.equal(c.snapshot().entries[0].selected, "finish");
});

// ── Continue and Finish: a pick line made from the mark alone ──
const picks = (c) => lines(c, "pick").map((l) => l.text);
const chosen = (c, option) => lines(c, "pick").find((l) => l.option === option);

test("the Continue an input change logs in place of a Finish has no line of its own", async () => {
  const { c, run } = await setup(undefined, finishWorld());
  run(1);
  c.choose(0, "finish");
  run(1.5);
  c.setCondition("G", "B"); // moves the music
  assert.deepEqual(c.marks.map((m) => m.id), ["finish", "continue"]);
  assert.deepEqual(picks(c), ["Chosen: Finish"]);
});

test("an input change held back logs its Continue when it is made; cancelled, the Finish stands", async () => {
  const held = async () => {
    const { c, run } = await setup(undefined, finishWorld());
    run(1);
    c.choose(0, "finish");
    c.setInputTiming("last");
    run(1.5);
    c.setCondition("G", "B");
    assert.ok(c.queued, "held back");
    assert.deepEqual(c.marks.map((m) => m.id), ["finish"], "nothing logged yet");
    assert.equal(c.snapshot().entries[0].selected, "continue", "the music is to go on");
    return { c, run };
  };
  const a = await held();
  a.c.cancelHeld();
  assert.equal(a.c.snapshot().entries[0].selected, "finish");
  a.run(14);
  assert.deepEqual(a.c.marks.map((m) => m.id), ["finish"]);
  assert.ok(a.c.finished, "the Finish ended the music");
  const b = await held();
  b.run(14);
  assert.equal(b.c.queued, null, "made");
  assert.deepEqual(b.c.marks.map((m) => [m.id, m.carried]), [["finish", undefined], ["continue", true]]);
  assert.equal(b.c.marks[1].at, by(b.c, "input")[0].at, "with its change");
  assert.deepEqual(picks(b.c), ["Chosen: Finish"]);
  assert.ok(!b.c.finished);
  b.c.remove(line(b.c, "G"));
  assert.deepEqual(b.c.marks.map((m) => m.id), ["finish"], "and it goes with the change");
});

test("a Continue picked at the time of an unrelated input change is the listener's own", async () => {
  const { c, run } = await setup(undefined, finishWorld());
  run(1);
  await c.pause();
  c.choose(0, "finish");
  c.setCondition("U", "x"); // the mix only: no Continue of its own
  c.choose(0, "continue");
  assert.deepEqual(c.marks.map((m) => [m.id, m.at]), [["finish", S(1)], ["continue", S(1)]]);
  assert.deepEqual(picks(c), ["Chosen: Finish", "Chosen: Continue"]);
  const again = await setup(undefined, finishWorld());
  again.c.loadLog(c.saveLog());
  assert.deepEqual(picks(again.c), ["Chosen: Finish", "Chosen: Continue"], "and stays so in a saved log");
  c.remove(line(c, "U"));
  assert.deepEqual(c.marks.map((m) => m.id), ["finish", "continue"], "removing the change leaves it");
});

test("of two input changes at the same moment, the Continue goes only with the one that carried it", async () => {
  const made = async () => {
    const { c, run } = await setup(undefined, finishWorld());
    run(1);
    await c.pause();
    c.choose(0, "finish");
    c.setCondition("G", "B"); // moves the music: carries a Continue
    c.setCondition("U", "x"); // the mix only, the same sample: carries none
    assert.deepEqual(c.marks.map((m) => [m.id, m.at, !!m.carried]), [["finish", S(1), false], ["continue", S(1), true]]);
    assert.equal(c.timeline.log[c.marks[1].command].input[0], "G", "the mark names its change");
    return c;
  };
  const a = await made();
  a.remove(line(a, "U"));
  assert.deepEqual(a.marks.map((m) => m.id), ["finish", "continue"], "removing the other change leaves it");
  assert.equal(a.timeline.log[a.marks[1].command].input[0], "G", "still naming its change");
  a.remove(line(a, "G"));
  assert.deepEqual(a.marks.map((m) => m.id), ["finish"], "and it goes with its own");
  // Saved and loaded, the mark still names its change.
  const b = await made(),
    again = await setup(undefined, finishWorld());
  again.c.loadLog(b.saveLog());
  again.c.remove(line(again.c, "U"));
  assert.deepEqual(again.c.marks.map((m) => m.id), ["finish", "continue"]);
});

test("removing a Finish lets the music go on past the exit cue", async () => {
  const { c, run } = await setup(undefined, finishWorld());
  run(1);
  c.choose(0, "finish");
  run(12);
  assert.ok(c.finished, "the music ended");
  const finish = chosen(c, "finish");
  assert.deepEqual([finish.text, finish.entry, finish.mark, finish.commands], ["Chosen: Finish", 0, S(1), undefined]);
  const trial = c.removal(finish);
  assert.deepEqual([trial.substantial, trial.label, trial.at, trial.dropped], [true, "Finish", S(1), 0]);
  assert.match(trial.note, /^The music goes on to .+ at 0:06\.\d instead of ending with .+\.$/);
  const steps = c.undos.length;
  assert.deepEqual(c.remove(finish), { label: "Finish", dropped: 0 });
  assert.deepEqual([c.marks, picks(c), c.finished, c.timeline.time, c.undos.length], [[], [], null, S(1), steps + 1]);
  assert.equal(c.snapshot().entries[0].selected, "continue");
  c.undo();
  assert.deepEqual(c.marks.map((m) => m.id), ["finish"]);
});

test("removing a Finish already given up by a Continue changes nothing", async () => {
  const { c, run } = await setup(undefined, finishWorld());
  run(1);
  c.choose(0, "finish");
  run(2);
  c.choose(0, "continue");
  run(8);
  assert.deepEqual(picks(c), ["Chosen: Finish", "Chosen: Continue"]);
  const trial = c.removal(chosen(c, "finish"));
  assert.deepEqual([trial.substantial, trial.note], [false, "The music stays the same."]);
  c.remove(chosen(c, "finish"));
  assert.deepEqual(c.marks.map((m) => m.id), ["continue"]);
  assert.deepEqual(ids(c), ["f1", "f2"]);
});

test("removing the Continue that gave up a Finish brings the Finish back: the log ends at its exit cue", async () => {
  const { c, run } = await setup(undefined, finishWorld());
  run(1);
  c.choose(0, "finish");
  run(2);
  c.choose(0, "continue");
  run(8);
  assert.deepEqual(ids(c), ["f1", "f2"]);
  const exit = c.record.voice(c.entries[0].voice).exitAt;
  const trial = c.removal(chosen(c, "continue"));
  assert.deepEqual([trial.substantial, trial.label, trial.dropped], [true, "Continue", 0]);
  assert.match(trial.note, /^The music ends with .+ at 0:06\.\d instead of going on\.$/);
  c.remove(chosen(c, "continue"));
  assert.deepEqual(c.marks.map((m) => m.id), ["finish"]);
  assert.deepEqual([ids(c), c.head, c.timeline.time], [["f1"], exit, S(2)]);
  assert.equal(c.snapshot().entries[0].selected, "finish");
});

test("what was logged after the exit cue goes with the Continue, and the trial says so", async () => {
  const { c, run } = await setup(undefined, finishWorld());
  run(1);
  c.choose(0, "finish");
  run(2);
  c.choose(0, "continue");
  run(7);
  c.setCondition("U", "x");
  c.choose(1, "continue");
  run(8);
  const trial = c.removal(chosen(c, "continue"));
  assert.equal(trial.dropped, 1, "the later Continue");
  assert.match(trial.note, /instead of going on, and what was logged after that goes\.$/);
  assert.deepEqual(c.remove(chosen(c, "continue")), { label: "Continue", dropped: 1 });
  assert.deepEqual([by(c, "input").length, c.marks.map((m) => m.id), ids(c)], [0, ["finish"], ["f1"]]);
});

test("a removal is one undo step that brings back the log and the playhead", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.setCondition("G", "B");
  run(5);
  await c.pause();
  const before = state(c),
    steps = c.undos.length;
  c.remove(line(c, "G"));
  assert.equal(c.undos.length, steps + 1);
  assert.equal(c.phase, "paused", "paused, it stays paused");
  assert.equal(c.snapshot().current.index, 0);
  c.undo();
  assert.equal(state(c).replace(/,\d+,\d+,"paused"/, ""), before.replace(/,\d+,\d+,"paused"/, ""));
  assert.equal(c.timeline.time, S(5));
  assert.deepEqual(ids(c), ["a1", "b1"]);
  c.redo();
  assert.deepEqual(ids(c), ["a1"]);
});

test("playing, the music plays on from the removed event", async () => {
  const { c, run, at } = await setup();
  run(1.5);
  c.setCondition("G", "B");
  run(5);
  c.remove(line(c, "G"));
  assert.equal(c.phase, "playing");
  run(at() + 2);
  assert.ok(c.timeline.time > S(3), "on from there");
  assert.deepEqual(ids(c), ["a1"], "with the piece it now stays on");
});

test("a Library handoff stays as it was", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.setCondition("G", "B");
  run(5);
  c.handoff = { at: 0, entered: c.entries[0].enteredAt, segment: "a1" };
  const kept = { ...c.handoff };
  c.remove(line(c, "G"));
  assert.deepEqual(c.handoff, kept);
});

test("a change held back shows as waiting where it lands, and can be cancelled", async () => {
  const immediate = (w) => w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(rule("PR", "Immediate"));
  const { c, run } = await setup(immediate);
  c.setInputTiming("last");
  run(1.5);
  c.setCondition("U", "x");
  c.setCondition("G", "R");
  const waiting = () => c.snapshot().entries[0].history.filter((l) => l.kind === "waiting");
  assert.deepEqual(waiting().map((l) => [l.at, l.input, l.text]), [
    [9, "U", "Waiting · Group U → Value x"],
    [9, "G", "Waiting · Situation → Value R"],
  ]);
  const steps = c.undos.length;
  c.cancelHeld("U");
  assert.deepEqual(c.queued.ids, ["G"], "the rest still waits");
  assert.equal(c.effective().groups.U, undefined);
  c.cancelHeld("G");
  assert.equal(c.queued, null);
  assert.deepEqual(waiting(), []);
  assert.equal(c.undos.length, steps + 2);
  c.undo();
  assert.deepEqual(c.queued.ids, ["G"]);
  run(10);
  assert.equal(by(c, "input").length, 1, "made as it was held");
});

test("a loaded log's slider drags stay apart from new ones", async () => {
  const { c, run } = await setup();
  run(1);
  const gesture = {};
  c.setParameter("lvl", 5, gesture);
  run(2);
  c.loadLog(c.saveLog());
  c.seek(0, 3);
  c.setParameter("lvl", 7, {});
  const [a, b] = by(c, "input");
  assert.notEqual(a.gesture, b.gesture);
});

test("a trial that cannot finish within the replay limit counts as substantial; the removal is made in full", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.setCondition("U", "x");
  run(3);
  const derive = c.derive.bind(c);
  c.derive = (commands, marks, upTo, o = {}) => {
    if (o.bounded) throw Error("Music log exceeds the replay limit.");
    return derive(commands, marks, upTo, o);
  };
  const trial = c.removal(line(c, "U"));
  assert.deepEqual([trial.substantial, trial.unchecked], [true, true]);
  assert.equal(trial.note, "Whether the music changes could not be checked: music log exceeds the replay limit.");
  c.remove(line(c, "U"));
  assert.equal(by(c, "input").length, 0);
});
