// What the "Where next" window and the seek-bar ticks are fed: every way on
// from a piece, its decision points, picks held back to the last of them and
// start settings kept past the start event's own timers.
import test from "node:test";
import assert from "node:assert/strict";
import { fromSeconds as S } from "../../../src/music-logic/engine/engine.ts";
import { action, rule, setState, sw } from "../../helpers/music-fixtures.js";
import { ids, near, setup, voicesOf } from "../../helpers/music-session-setup.js";

const current = (c) => c.snapshot().entries.find((e) => e.state === "current");
const option = (c, id) => current(c).options.find((o) => o.id === id);
const commandsBy = (c, by) => c.timeline.commands.filter((x) => x.by === by);

// MUSIC under a game-mode selector, with another mode beside it.
function scoped(w) {
  w.nodes.x1 = { ...w.nodes.d1, parent: ["PX"] };
  w.segments.set("x1", { ...structuredClone(w.segments.get("d1")), id: "x1" });
  w.nodes.PX = { ...structuredClone(w.nodes.PD), children: ["x1"], parent: ["TOP"] };
  w.nodes.PX.pPlayList[0].AkMusicRanSeqPlaylistItem.pPlayList.AkMusicRanSeqPlaylistItem[0].SegmentID = "x1";
  w.nodes.TOP = sw([["M", "State"]], [["PU", "MUSIC"], ["AC", "PX"]]);
  w.nodes.MUSIC.parent = ["TOP"];
  w.nodes.p1 = action("CAkActionPlay", { idExt: "TOP" });
  w.nodes.s4 = setState("M", "PU");
  w.nodes.START.actions.push("s4");
  w.settings.stateGroups.M = { transitionMs: 0 };
  w.settings.names.M = "SC_Music_Master";
}

test("every way on is an option with the music it leads to, the inputs it sets and when it is heard", async () => {
  const { c, run } = await setup();
  run(1);
  const options = current(c).options;
  assert.deepEqual(options.filter((o) => o.kind === "own").map((o) => o.id), ["continue"]);
  const inputs = options.filter((o) => o.kind === "input");
  assert.deepEqual(new Set(inputs.map((o) => o.id)), new Set(["G=B", "G=C", "G=D", "G=R/r1", "G=R/r2", "G=R/r3", "G=F", "G=K"]));
  const b = option(c, "G=B");
  assert.deepEqual(b.needs, [{ group: "G", name: "Situation", value: "B", valueName: "Battle" }]);
  assert.equal(b.sync, "at the next bar");
  assert.equal(b.elsewhere, false);
  assert.ok(b.music);
  assert.equal(option(c, "G=C").sync, "at the exit cue");
  assert.equal(option(c, "G=D").sync, "at the next custom cue");
  assert.equal(option(c, "G=R/r1").sync, "at the exit cue", "no rule: the exit cue");
});

test("changes that leave the current game mode are listed after those that fit it", async () => {
  const { c, run } = await setup(scoped);
  run(1);
  assert.deepEqual(ids(c), ["a1"]);
  const inputs = current(c).options.filter((o) => o.kind === "input");
  const far = inputs.filter((o) => o.elsewhere).map((o) => o.id);
  assert.deepEqual(far, ["M=AC"]);
  assert.equal(inputs.at(-1).id, "M=AC");
  assert.ok(inputs.length > 3, "the changes within the mode are all still there");
  c.choose(0, "M=AC");
  run(12);
  assert.ok(ids(c).includes("x1"), "and it can be picked");
});

test("a piece's decision points are where its transitions on offer can leave it", async () => {
  const { c, run } = await setup();
  run(1);
  // a1: entry 1 s, exit 9 s, bars every 2 s; only "ToHigher" cues count for D.
  assert.deepEqual(current(c).points, { anywhere: false, at: [3, 4, 5, 7] });
  const anywhere = await setup((w) => w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(rule("PR", "Immediate")));
  anywhere.run(1);
  assert.equal(current(anywhere.c).points.anywhere, true);
});

test("a change shows where it will be heard: planned, pointed at, or held back", async () => {
  const { c, run } = await setup();
  run(1.5);
  assert.deepEqual(current(c).landings, []);
  c.point({ index: 0, id: "G=B", when: "soon" });
  assert.deepEqual(current(c).landings, [{ kind: "pointed", at: 3 }], "the next bar");
  c.point({ index: 0, id: "G=B", when: "last" });
  assert.deepEqual(current(c).landings, [{ kind: "pointed", at: 9 }], "the last bar: the exit cue");
  c.point({ index: 0, id: "G=D", when: "soon" });
  assert.deepEqual(current(c).landings, [{ kind: "pointed", at: 4 }], "the cue the rule asks for");
  c.point(null);
  c.setCondition("G", "B");
  const [heard, made] = current(c).landings;
  assert.deepEqual(heard, { kind: "planned", at: 3 }, "where it is heard");
  assert.equal(made.kind, "applied");
  near(made.at, 1.45, "and where it was made: the playhead");
  run(5);
  assert.deepEqual(c.snapshot().entries[0].landings, [], "the marks go with the piece");
});

test("a pick held back is made in time for the piece's last decision point", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.choose(0, "G=B", "last");
  let e = current(c);
  assert.equal(e.selected, "G=B");
  assert.equal(e.waiting, true);
  assert.deepEqual(e.landings, [{ kind: "held", at: 9 }]);
  assert.equal(c.sync.groups.G, "A", "nothing has changed yet");
  assert.equal(commandsBy(c, "pick").length, 0);
  run(6.5);
  assert.equal(c.sync.groups.G, "A", "nor by the bar before the last");
  run(12);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  const [pick] = commandsBy(c, "pick");
  assert.ok(pick.at > S(7.05) && pick.at <= S(8.05), "after the bar before, a second ahead of the last: " + pick.at / 48000);
  near(c.entries[1].enteredAt / 48000, 9.05, "the new piece enters on the exit cue");
  assert.equal(c.snapshot().entries[0].selected, "G=B");
  assert.equal(c.snapshot().entries[0].waiting, false);
  // The log replays the same way.
  c.loadLog(c.saveLog());
  assert.deepEqual(ids(c), ["a1", "b1"]);
});

test("picked as soon as the music allows, the same change is heard at the next decision point", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.choose(0, "G=B", "soon");
  assert.equal(c.sync.groups.G, "B");
  run(5);
  near(c.entries[1].enteredAt / 48000, 3.05, "the next bar");
});

test("a pick held back gives way to a seek, another pick or a changed input", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.choose(0, "G=B", "last");
  c.seek(0, 2);
  assert.equal(current(c).waiting, false);
  assert.equal(current(c).selected, "continue");
  c.choose(0, "G=B", "last");
  c.choose(0, "continue");
  assert.equal(current(c).waiting, false);
  c.choose(0, "G=B", "last");
  c.setCondition("G", "C");
  assert.equal(current(c).waiting, false);
  run(14);
  assert.deepEqual(ids(c), ["a1", "c1"], "only the input change happened");
});

test("a pick held back moves on at the decision point", async () => {
  const { c, run } = await setup();
  run(1.5);
  c.choose(0, "G=C", "last");
  run(14);
  assert.deepEqual(ids(c), ["a1", "c1"]);
});

test("a held-back pick too late for its piece is made at once", async () => {
  const { c, run } = await setup();
  run(8.9);
  c.choose(0, "G=B", "last");
  assert.equal(current(c).waiting, false);
  assert.equal(c.sync.groups.G, "B");
});

test("a start setting the start event's own timer would undo is kept", async () => {
  const late = (w) => {
    w.nodes.s5 = setState("G", "A", 900);
    w.nodes.START.actions.push("s5");
  };
  const { c, run } = await setup(late, { before: (s) => s.setCondition("G", "B") });
  run(3);
  assert.equal(c.sync.groups.G, "B");
  assert.deepEqual(ids(c), ["b1"]);
  const [keep] = commandsBy(c, "keep");
  assert.equal(keep.at, S(0.9) + 1);
  assert.deepEqual(keep.groups, { G: "B" });
  assert.ok(c.entries[0].history.some((h) => /Kept start setting/.test(h.text)));
  run(12);
  assert.deepEqual([...new Set(ids(c))], ["b1"], "the music never left for the timer's value");
  c.loadLog(c.saveLog());
  assert.deepEqual([...new Set(ids(c))], ["b1"]);
  // A value the listener changes before the timer is theirs, not the start's.
  const other = await setup(late, { before: (s) => s.setCondition("G", "B") });
  other.run(0.5);
  other.c.setCondition("G", "C");
  other.run(3);
  assert.equal(other.c.sync.groups.G, "A", "the timer acts on the later value as the game would");
  assert.equal(commandsBy(other.c, "keep").length, 0);
});

test("start-up that moves the music at once is left to finish unheard, then the start settings are set again", async () => {
  // The controller's opening cue sets B, and C leaves for B on the spot.
  const { c, host, run } = await setup(undefined, {
    before: (s) => {
      s.setCondition("G", "C");
      s.setCondition("I", "High");
    },
  });
  run(2);
  assert.deepEqual(ids(c), ["c1"], "the log starts with the situation that was set");
  assert.equal(c.sync.groups.G, "C");
  assert.deepEqual(commandsBy(c, "keep").map((x) => [x.at, x.groups]), [[S(5.5), { G: "C" }]]);
  assert.equal(voicesOf(host, "b1").length, 0, "start-up's detour is not played");
  near(voicesOf(host, "c1")[0].start, 0.05, "the piece is heard at once");
  near(voicesOf(host, "c1")[0].offset, 0, "from its start");
  // Saved and loaded, the log still starts there.
  c.loadLog(c.saveLog());
  assert.deepEqual(ids(c), ["c1"]);
  assert.equal(c.snapshot().timeline.position, 0);
});

test("before a start setting is kept, the prediction already counts on it", async () => {
  const late = (w) => {
    w.nodes.s5 = setState("G", "A", 900);
    w.nodes.START.actions.push("s5");
  };
  const { c, run } = await setup(late, { before: (s) => s.setCondition("G", "B") });
  run(0.3);
  assert.deepEqual(ids(c), ["b1"]);
  assert.equal(c.snapshot().nextTrackName, "Music · Part 1", "b1 again, not where the timer's value would lead");
});