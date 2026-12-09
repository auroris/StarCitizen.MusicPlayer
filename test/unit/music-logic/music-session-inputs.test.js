// Game Inputs during a piece: options re-ranked for the inputs as they
// stand, changes held back for a beat, a bar or the last decision point,
// and predictions that follow a pick while paused or stopped.
import test from "node:test";
import assert from "node:assert/strict";
import { fromSeconds as S } from "../../../src/music-logic/engine/engine.ts";
import { rule } from "../../helpers/music-fixtures.js";
import { cueHash } from "../../../src/music-logic/engine/catalog.ts";
import { inputTiming } from "../../../src/music-logic/session/schedule.ts";
import { leaveBy, syncPoints } from "../../../src/music-logic/session/points.ts";
import { ids, loopWorld, near, setup } from "../../helpers/music-session-setup.js";

const current = (c) => c.snapshot().entries.find((e) => e.state === "current");
const inputs = (c) => current(c).options.filter((o) => o.kind === "input").map((o) => o.id);
const commandsBy = (c, by) => c.timeline.commands.filter((x) => x.by === by);
const condition = (c, id) => c.snapshot().conditions.find((x) => x.id === id);
// R leaves A, and A leaves R, the moment the input changes.
const immediate = (w) => w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(rule("PR", "Immediate"), rule("PA", "Immediate"));

test("last timing finds an immediate transition's exact sample without repeated previews", async (t) => {
  const { c, run } = await setup(immediate);
  run(1.5);
  const preview = t.mock.method(c.timeline, "preview");
  const timing = inputTiming(c.timeline, c.musicRoot, c.catalog, "last", { type: "setGameSync", groups: { G: "R" } });
  assert.deepEqual(timing, { at: 432000, heard: 434400 });
  const times = preview.mock.calls.map(call => call.arguments[0][0].at);
  assert.equal(new Set(times).size, times.length);
  assert.ok(times.length <= 7);
});

for (const [sync, expected] of [["EntryMarker", 48000], ["NextMarker", 192000]]) {
  test(`displayed ${sync} point matches the engine boundary`, async () => {
    const { c } = await setup(w => {
      w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = rule("PB", sync, { filter: cueHash("ToHigher") });
    });
    const way = leaveBy(c.catalog, "a1", "b1");
    const engine = c.timeline.engine;
    const voice = engine.voices().find(v => v.segment === "a1");
    const point = engine.syncPoint(engine.lane(c.musicRoot), way, voice.entryAt, [voice]);
    assert.equal(way.sync, sync);
    assert.equal(point.at - voice.origin, expected);
    assert.deepEqual(syncPoints(c.catalog, "a1", way), [expected]);
  });
}

test("the ways on are ranked again when a game input changes during the piece", async () => {
  const { c, run } = await setup();
  run(1);
  assert.ok(inputs(c).includes("G=C") && !inputs(c).includes("G=A"));
  c.setCondition("G", "C");
  assert.ok(!inputs(c).includes("G=C"), "where the inputs now lead is no longer a way on");
  assert.ok(inputs(c).includes("G=A"), "and the way back is");
  // The game changing an input re-ranks them too.
  c.inject({ type: "setState", group: "G", value: "D" });
  assert.ok(inputs(c).includes("G=C") && !inputs(c).includes("G=D"));
});

test("a way on that was taken stays listed and picked after its inputs re-rank the list", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.choose(0, "G=B");
  const e = current(c);
  assert.equal(e.selected, "G=B");
  assert.equal(inputs(c)[0], "G=B", "first, so the row can show it");
  assert.ok(inputs(c).includes("G=A"));
  run(5);
  // The log still loads: the pick is valid though the list has moved on.
  c.loadLog(c.saveLog());
  assert.deepEqual(ids(c), ["a1", "b1"]);
  assert.equal(c.snapshot().entries[0].selected, "G=B");
});

test("a game input change held for the next bar is timed so the music moves on it", async () => {
  const { c, run } = await setup(immediate);
  c.setInputTiming("bar");
  assert.equal(c.snapshot().inputTiming, "bar");
  run(1.5);
  c.setCondition("G", "R");
  assert.equal(c.sync.groups.G, "A", "not made yet");
  assert.deepEqual([condition(c, "G").value, condition(c, "G").waiting], ["R", true], "but shown as chosen, waiting");
  assert.deepEqual(current(c).landings, [{ kind: "held", at: 3 }], "the next bar of a1");
  run(2.9);
  assert.equal(c.sync.groups.G, "A");
  run(4);
  assert.equal(c.sync.groups.G, "R");
  assert.equal(condition(c, "G").waiting, false);
  const [made] = commandsBy(c, "input");
  assert.deepEqual(made.groups, { G: "R" });
  near(c.entries[1].enteredAt / 48000, 3.05, "the new piece enters on the bar line");
  assert.ok(c.entries[0].history.some((h) => /You set · Situation/.test(h.text)));
});

test("held for the next beat, the same change lands a beat away", async () => {
  const { c, run } = await setup(immediate);
  c.setInputTiming("beat");
  run(1.6);
  c.setCondition("G", "R");
  assert.deepEqual(current(c).landings, [{ kind: "held", at: 2 }], "beats every half second from the entry cue");
  run(3);
  near(c.entries[1].enteredAt / 48000, 2.05, "on the beat");
});

test("a change too slow to be heard by the next bar is held for the one after", async () => {
  // C is left for at once, and heard after c1's half-second lead-in.
  const { c, run } = await setup((w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[1] = rule("PC", "Immediate")));
  c.setInputTiming("bar");
  run(2.8); // a1's next bar is at 3.05 s
  c.setCondition("G", "C");
  assert.equal(c.sync.groups.G, "A", "not made at once, to land between two bars");
  assert.deepEqual([condition(c, "G").value, condition(c, "G").waiting], ["C", true]);
  assert.deepEqual(current(c).landings, [{ kind: "held", at: 5 }], "the bar after");
  run(6);
  assert.equal(c.sync.groups.G, "C");
  assert.deepEqual(ids(c), ["a1", "c1"]);
  near(c.entries[1].enteredAt / 48000, 5.05, "the new piece enters on the bar line");
});

for (const [mode, seconds] of [["beat", 3.55], ["bar", 4.05]]) {
  test(`manual ${mode} timing follows the destination grid after a SameTime entry`, async () => {
    const { c, run } = await setup(w => {
      w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = rule("PB", "Immediate", { entry: "SameTime" });
    });
    run(3.2);
    c.setCondition("G", "B");
    run(3.4);
    assert.deepEqual(ids(c), ["a1", "b1"]);
    const timing = inputTiming(c.timeline, c.musicRoot, c.catalog, mode, { type: "setGameSync", groups: { G: "B" } });
    assert.equal(timing.heard, S(seconds));
  });
}

test("held for the last decision point, a change is made in time for the exit cue", async () => {
  const { c, run } = await setup(immediate);
  c.setInputTiming("last");
  run(1.5);
  c.setCondition("G", "R");
  assert.deepEqual(current(c).landings, [{ kind: "held", at: 9 }]);
  run(8);
  assert.equal(c.sync.groups.G, "A");
  run(10);
  near(c.entries[1].enteredAt / 48000, 9.05, "the piece was heard to its exit cue");
});

test("a change whose transition already waits that long is made at once", async () => {
  const { c, run } = await setup();
  c.setInputTiming("bar");
  run(1.5);
  c.setCondition("G", "B"); // the rule to B waits for the next bar itself
  assert.equal(c.sync.groups.G, "B");
  assert.equal(condition(c, "G").waiting, false);
  assert.equal(current(c).landings[0].kind, "planned");
  c.setCondition("G", "C"); // and the rule to C for the exit cue
  assert.equal(c.sync.groups.G, "C");
});

test("a change that only alters the mix is made on the point itself", async () => {
  const { c, run } = await setup();
  c.setInputTiming("bar");
  run(1.5);
  c.setCondition("H", "X"); // no music hangs on H
  assert.equal(c.sync.groups.H, undefined);
  assert.deepEqual(current(c).landings, [{ kind: "held", at: 3 }]);
  run(3.2);
  assert.equal(c.sync.groups.H, "X");
  assert.equal(commandsBy(c, "input")[0].at, S(3.05));
});

test("changes held back together are made together, and give way to a seek or a pick", async () => {
  const { c, run } = await setup(immediate);
  c.setInputTiming("last");
  run(1.5);
  c.setCondition("H", "X");
  c.setCondition("G", "R");
  assert.deepEqual([condition(c, "G").value, c.effective().groups.H], ["R", "X"]);
  assert.deepEqual([c.sync.groups.G, c.sync.groups.H], ["A", undefined]);
  c.setCondition("G", "C"); // the rule to C waits for the exit cue itself
  assert.deepEqual([c.sync.groups.G, c.sync.groups.H], ["C", "X"], "changing an input at once makes what was waiting with it");
  assert.equal(current(c).landings.some((l) => l.kind === "held"), false);
  c.setCondition("G", "R");
  c.seek(0, 2);
  assert.equal(condition(c, "G").value, "C", "a seek drops it");
  c.setCondition("G", "R");
  c.choose(0, "continue");
  assert.equal(condition(c, "G").value, "C", "and so does a pick");
});

test("changing the timing times the changes held back again", async () => {
  const { c, run } = await setup(immediate);
  const held = () => current(c).landings.filter((l) => l.kind === "held");
  c.setInputTiming("last");
  run(1.6);
  c.setCondition("H", "X");
  c.setCondition("G", "R");
  assert.deepEqual(held(), [{ kind: "held", at: 9 }], "for the last decision point");
  c.setInputTiming("bar");
  assert.deepEqual(held(), [{ kind: "held", at: 3 }], "now for the next bar");
  assert.deepEqual([c.sync.groups.G, c.sync.groups.H], ["A", undefined], "still not made");
  assert.deepEqual([condition(c, "G").waiting, c.queued.ids], [true, ["H", "G"]]);
  c.setInputTiming("beat");
  assert.deepEqual(held(), [{ kind: "held", at: 2 }], "and for the next beat");
  c.setInputTiming("last");
  assert.deepEqual(held(), [{ kind: "held", at: 9 }], "and back");
  c.setInputTiming("bar");
  run(4);
  assert.deepEqual([c.sync.groups.G, c.sync.groups.H], ["R", "X"], "made together");
  assert.equal(commandsBy(c, "input").length, 1);
  near(c.entries[1].enteredAt / 48000, 3.05, "the new piece enters on the bar line");
});

test("changing the timing to at once makes the changes held back, as one undo step with their edit", async () => {
  const { c, run } = await setup(immediate);
  c.setInputTiming("last");
  run(1.5);
  c.setCondition("G", "R");
  const steps = c.undos.length;
  c.setInputTiming("last");
  assert.ok(c.queued, "the same timing again changes nothing");
  c.setInputTiming("now");
  assert.equal(c.queued, null);
  assert.equal(c.sync.groups.G, "R");
  assert.equal(condition(c, "G").waiting, false);
  assert.equal(commandsBy(c, "input")[0].at, S(1.5), "at the playhead");
  assert.equal(c.undos.length, steps, "no undo step of its own");
  run(2.5);
  assert.match(ids(c).join(), /^a1,r\d$/, "the music has moved on");
  c.undo();
  assert.deepEqual([c.sync.groups.G, c.queued, commandsBy(c, "input").length], ["A", null, 0], "one undo takes the edit back");
});

test("changing the timing with nothing held back, or while paused, leaves the log as it is", async () => {
  const { c, run } = await setup(immediate);
  run(1.5);
  const log = () => JSON.stringify([c.timeline.commands, c.marks, c.undos.length]);
  const before = log();
  for (const when of ["bar", "last", "beat", "now", "nonsense"]) c.setInputTiming(when);
  assert.equal(log(), before);
  assert.equal(c.snapshot().inputTiming, "now", "a timing that is not one is ignored");
  // Paused, a change is held back all the same, and timed again there.
  await c.pause();
  c.setInputTiming("last");
  c.setCondition("G", "R");
  c.setInputTiming("bar");
  assert.equal(c.phase, "paused");
  assert.deepEqual(current(c).landings.filter((l) => l.kind === "held"), [{ kind: "held", at: 3 }]);
  assert.equal(c.sync.groups.G, "A");
});

test("before the music starts and when stopped, inputs change at once whatever the timing", async () => {
  const { c, run } = await setup();
  c.setInputTiming("bar");
  run(1.5);
  c.stop();
  c.setCondition("H", "X");
  assert.equal(c.sync.groups.H, "X");
});

test("a pick while paused or stopped shows at once where the music would go", async () => {
  const { c, run } = await setup(undefined, loopWorld({ label: (id) => id }));
  run(2);
  await c.pause();
  c.choose(0, "finish");
  assert.equal(c.snapshot().nextTrackName, null, "nothing follows a Finish");
  c.choose(0, "continue");
  assert.match(c.snapshot().nextTrackName, /Part 1/);
  c.choose(0, "G=B");
  assert.ok(c.snapshot().nextTrackName, "the piece the change leads to");
  assert.notEqual(c.snapshot().nextTrackName, current(c).name);
  assert.equal(current(c).landings[0].kind, "planned");
  c.stop();
  const stopped = c.snapshot();
  assert.equal(stopped.phase, "stopped");
  assert.ok(stopped.nextTrackName, "stopped at the start of the piece, the log still says what follows");
  c.choose(0, "G=C");
  assert.notEqual(c.snapshot().nextTrackName, stopped.nextTrackName, "and a pick there changes it");
});

test("a pick held back shows in the prediction before it is made", async () => {
  const { c, run } = await setup();
  run(1.5);
  const before = c.snapshot().nextTrackName;
  c.choose(0, "G=B", "last");
  assert.equal(c.sync.groups.G, "A");
  assert.notEqual(c.snapshot().nextTrackName, before);
});
test("a game input changed in a piece's lead-in leaves the piece in the log", async () => {
  // a2 follows a1 with half a second of lead-in before its entry cue.
  for (const playing of [false, true]) {
    const { c, run, at } = await setup();
    run(12);
    assert.deepEqual(ids(c), ["a1", "a2"]);
    if (!playing) await c.pause();
    c.seek(1, 0);
    assert.ok(c.timeline.time < c.entries[1].enteredAt, "before the entry cue");
    c.setCondition("unused", "changed");
    assert.deepEqual(ids(c), ["a1", "a2"], "the piece is still there");
    const s = c.snapshot();
    assert.equal(s.current.index, 1);
    near(s.current.position, 0, "and the playhead where it was", 0.06);
    assert.equal(c.sync.groups.unused, "changed", "with the change made there");
    assert.equal(commandsBy(c, "input")[0].at < c.entries[1].enteredAt, true);
    c.setCondition("unused", "again");
    assert.deepEqual(ids(c), ["a1", "a2"], "a second change too");
    if (!playing) await c.playPause();
    run(at() + 3);
    assert.deepEqual(ids(c), ["a1", "a2"], "and it enters once when played");
    assert.equal(c.snapshot().current.index, 1);
  }
});
test("the Library's warning shows when the inputs silence the piece or some of its layers", async () => {
  const volume = (group, state, db) => ({
    AkStateGroupChunk: {
      ulStateGroupID: group,
      pStates: { AkState: [{ ulStateID: state, "AkPropBundle<float,unsigned short>": { pProps: { AkPropBundle: { pID: { label: "Volume" }, pValue: String(db) } } } }] },
    },
  });
  const muting = (w) => {
    w.nodes.PA.pStateChunks = volume("Z", "mute", -96);
    w.nodes.ta1 = { pStateChunks: volume("Y", "thin", -96) };
  };
  // The inputs the session starts with silence its first piece.
  const { c, run } = await setup(muting, { before: (s) => s.setCondition("Z", "mute") });
  assert.equal(c.snapshot().warning, "The game silences this piece at these values.");
  run(1);
  c.setCondition("Z", null);
  assert.equal(c.snapshot().warning, "");
  c.setCondition("Y", "thin");
  assert.equal(c.snapshot().warning, "1 of 1 layers silent at these values");
  // A change still held back already counts: it is what the inputs will be.
  c.setCondition("Y", null);
  c.setInputTiming("bar");
  c.setCondition("Z", "mute");
  assert.equal(c.sync.groups.Z, undefined);
  assert.equal(c.snapshot().warning, "The game silences this piece at these values.");
  // Before the start it is about the first piece the set-up leads to.
  c.reset();
  assert.equal(c.phase, "setup");
  assert.equal(c.snapshot().warning, "The game silences this piece at these values.");
});

test("a game event in a piece's lead-in leaves the piece in the log", async () => {
  const { c, run } = await setup();
  run(12);
  await c.pause();
  c.seek(1, 0);
  assert.ok(c.timeline.time < c.entries[1].enteredAt, "before the entry cue");
  c.inject({ type: "setState", group: "unused", value: "changed" });
  assert.deepEqual(ids(c), ["a1", "a2"], "the piece is still there");
  assert.equal(c.snapshot().current.index, 1);
  assert.equal(c.sync.groups.unused, "changed");
});

test("a piece with a Library entry can be opened there with the game state it had", async () => {
  const { c, run } = await setup(undefined, { inLibrary: (id) => id !== "b1" });
  run(1.5);
  c.setCondition("unused", "early");
  c.choose(0, "G=B");
  run(5);
  c.setCondition("unused", "late");
  const [a1, b1] = c.snapshot().entries;
  assert.deepEqual([a1.inLibrary, b1.inLibrary], [true, false]);
  assert.equal(c.libraryPiece(1), null, "nothing to open for a piece the Library does not list");
  const piece = c.libraryPiece(0);
  assert.equal(piece.segmentId, "a1");
  assert.deepEqual([piece.sync.groups.G, piece.sync.groups.unused], ["B", "early"], "as the inputs last stood during it");
  assert.equal(c.libraryPiece(7), null);
});
test("a parameter gliding to its value reaches the host on the playback clock and the download", async () => {
  const { c, host, run } = await setup();
  run(12);
  // After a seek the playback clock and the simulation's no longer agree.
  c.seek(0, 2);
  run(13);
  const offset = c.epoch.offset,
    made = c.timeline.time;
  assert.notEqual(offset, 0);
  c.inject({ type: "setParameter", parameter: "level", value: 5, transitionMs: 1000 });
  assert.equal(c.sync.parameters.level, 5, "the session's values are where it is going");
  assert.equal(c.sync.glides, undefined);
  const told = host.syncs.at(-1);
  assert.deepEqual([told.glides.level.start, told.glides.level.end], [made + offset, made + offset + 48000], "one second, on the host's clock");
  const logged = c.timeline.length;
  c.setCondition("G", "A");
  assert.equal(c.timeline.length, logged, "a glide under way does not make an unchanged input a change");
  await c.render();
  const change = host.renders[0].syncChanges.find((x) => x.sync.glides);
  assert.deepEqual([change.at, change.sync.glides.level.start, change.sync.glides.level.end], [made, made, made + 48000], "in the download, from the log's start");
});

test("game-driven parameter changes move the target while the rail follows the playhead", async () => {
  const { c, run } = await setup(w => {
    w.nodes.ta1 = { SwitchParams: { uGroupID: "level" } };
    w.settings.switchGroups = { level: { parameter: "p", points: [[0, "low"], [100, "high"]] } };
    w.settings.ramps = { p: { type: "SlewRate", up: 20, down: 20 } };
  });
  const slider = () => c.snapshot().parameters.find(p => p.id === "p");
  run(1);
  c.inject({ type: "setParameter", parameter: "p", value: 100 });
  run(2);
  const rising = slider();
  assert.equal(rising.value, 100);
  assert.ok(rising.actual > 15 && rising.actual < 25);
  c.inject({ type: "setParameter", parameter: "p", value: 0 });
  run(2.5);
  assert.equal(slider().value, 0);
  assert.ok(slider().actual > 0 && slider().actual < rising.actual);
});
