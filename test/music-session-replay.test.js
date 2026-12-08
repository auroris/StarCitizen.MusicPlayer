import test from "node:test";
import assert from "node:assert/strict";
import { cueHash, fromSeconds as S, toSeconds } from "../public/music-engine.js";
import { EXIT, action, meter, rule, setState } from "./helpers/music-fixtures.js";
import { FakeHost } from "./helpers/music-session-host.js";
import { audioOf, finishWorld, game, ids, lane, logged, near, setup, voicesOf } from "./helpers/music-session-setup.js";

// ── Inputs and history ───────────────────────────────────────────────────

test("active controller switches expose their parameter, and a drag records one input", async () => {
  const { c, run } = await setup((w) => {
    w.settings.switchGroups = { I: { parameter: "intensity", points: [[0, "Low"], [10, "High"]] } };
  });
  run(1);
  const slider = c.snapshot().parameters.find((p) => p.id === "intensity");
  assert.equal(slider.max, 10);
  assert.ok(!c.snapshot().conditions.some((g) => g.id === "I"));
  const gesture = {};
  c.setParameter("intensity", 8, gesture);
  c.setParameter("intensity", 10, gesture);
  run(7);
  const history = c.entries[0].history;
  assert.equal(history.filter((line) => line.text.startsWith("You set")).length, 1);
  assert.ok(history.some((line) => line.text.includes("0 → 10")));
  assert.ok(history.some((line) => line.text.includes("Battle")));
  assert.ok(history.some((line) => line.when > line.at));
  // The drag's line names both its logged commands, by their place in the log.
  const mine = history.find((line) => line.kind === "input");
  assert.equal(mine.input, "intensity");
  assert.deepEqual(mine.commands.map((i) => c.timeline.commands[i].parameters.intensity), [8, 10]);
  assert.ok(mine.commands.every((i) => c.timeline.commands[i].gesture === mine.gesture));
  assert.ok(history.some((line) => line.kind === "transition" && line.when > line.at));
  c.inject({ type: "stopLane", root: "CTRL" });
  assert.ok(!c.snapshot().parameters.some((p) => p.id === "intensity"));
  c.loadLog(c.saveLog());
  assert.deepEqual(c.entries[0].history, history, "history, with what made each line, is derived again on load");
});

test("the music system's and the logic lanes' lines come from the log: played, re-simulated, loaded, sought or undone alike", async () => {
  const cue = (eventID, ms) => ({ trackID: "0", sourceID: "0", eventID, fPlayAt: String(ms), fBeginTrimOffset: "0" });
  const { c, run } = await setup((w) => {
    w.nodes.EV = { type: "CAkEvent", actions: [] };
    w.segments.get("f1").tracks[0].clips.push(cue("EV", 1500));
    w.nodes.PF.pStingers = { CAkStinger: { TriggerID: "accent", SegmentID: "d1", numSegmentLookAhead: "0" } };
  }, finishWorld());
  run(1);
  c.choose(0, "finish");
  run(2);
  c.choose(0, "continue");
  run(2.5);
  c.inject({ type: "postTrigger", trigger: "accent" });
  run(9);
  const said = () => JSON.stringify(c.entries.map((e) => e.history));
  const kinds = new Set(c.entries.flatMap((e) => e.history.map((l) => l.kind)));
  for (const kind of ["pick", "event", "stinger", "logic"]) assert.ok(kinds.has(kind), kind);
  assert.deepEqual(c.entries[0].history.filter((l) => l.kind === "pick").map((l) => l.text), ["Chosen: Finish", "Chosen: Continue"]);
  const played = said();
  assert.equal(JSON.stringify(c.derive(c.timeline.commands, c.marks, c.head).record.entries.map((e) => e.history)), played, "re-simulated");
  c.seek(0, 1);
  assert.equal(said(), played, "sought");
  c.loadLog(c.saveLog());
  assert.equal(said(), played, "loaded");
  c.undo();
  c.redo();
  assert.equal(said(), played, "undone and redone");
});

test("transition history times the boundary and records cancellation", async () => {
  const { c, run } = await setup();
  run(1.5);
  game(c, "G", "B");
  const line = c.entries[0].history.find((l) => l.when != null);
  near(line.when, 3, "the next bar, from the entry's origin");
  assert.match(line.text, /Transition to .* · Next Bar/);
  run(2);
  game(c, "G", "A");
  assert.match(line.text, /cancelled/);
});

test("seeking restores inputs on either side of a change and a paused edit branches there", async () => {
  const { c, run } = await setup();
  run(3);
  c.setParameter("fps", 5500);
  run(6);
  c.setParameter("fps", 6200);
  run(12);
  const saved = c.saveLog();
  c.loadLog(saved);
  c.seek(0, 2);
  assert.equal(c.sync.parameters.fps, undefined);
  c.seek(0, 4);
  assert.equal(c.sync.parameters.fps, 5500);
  c.setParameter("fps", 5500);
  assert.equal(c.saveLog(), saved);
  c.setParameter("fps", 3300);
  assert.deepEqual(ids(c), ["a1"]);
  assert.equal(c.phase, "paused");
  assert.equal(c.entries[0].history.some((line) => line.text.includes("6200")), false);
  assert.equal(c.entries[0].changes.at(-1).at, 4);
  await c.playPause();
  run(14);
  assert.equal(c.sync.parameters.fps, 3300);
  c.seek(0, 1);
  assert.equal(c.sync.parameters.fps, undefined);
  run(18);
  assert.equal(c.sync.parameters.fps, 3300);
});

test("a live edit in an earlier piece removes the old future immediately", async () => {
  const { c, run } = await setup();
  run(3);
  c.setParameter("fps", 5500);
  run(12);
  c.seek(0, 1);
  c.setParameter("fps", 700);
  assert.deepEqual(ids(c), ["a1"]);
  assert.equal(c.entries[0].changes.length, 1);
  assert.equal(c.entries[0].record.sync.parameters.fps, undefined);
  run(16);
  assert.equal(c.sync.parameters.fps, 700);
});

test("pausing for Library keeps the same timed transition on return", async () => {
  const { c, run } = await setup();
  run(2);
  game(c, "G", "B");
  const plan = lane(c).pending;
  assert.ok(plan);
  const position = c.at();
  await c.pause();
  await c.playPause();
  assert.deepEqual(c.at(), position);
  assert.deepEqual(lane(c).pending, plan);
  assert.deepEqual(ids(c), ["a1"]);
  run(toSeconds(plan.boundary) + 1);
  assert.deepEqual(ids(c), ["a1", "b1"]);
});

for (const viaFile of [false, true]) {
  test("controller timers, queued cues and transitions survive a " + (viaFile ? "saved-log" : "live") + " branch", async () => {
    const original = await setup();
    const followed = await setup();
    for (const w of [original, followed]) {
      w.run(1.2);
      game(w.c, "I", "High"); // The silent controller waits for its named marker.
      w.run(2);
    }
    const position = followed.c.at().seconds;
    const file = followed.c.saveLog();
    followed.run(8);
    if (viaFile) followed.c.loadLog(file);
    followed.c.seek(0, position);
    if (viaFile) await followed.c.playPause();
    for (const w of [original, followed]) w.c.setParameter("fps", 600);
    assert.equal(lane(followed.c, "CTRL").pending.boundary, lane(original.c, "CTRL").pending.boundary, "controller boundary");
    assert.deepEqual(followed.c.timeline.engine.snapshot().delayed, original.c.timeline.engine.snapshot().delayed, "delayed state change");
    for (const at of [2.9, 3.4, 4.9, 5.3, 7]) {
      original.run(at);
      followed.run(audioOf(followed.c, S(at)));
      assert.deepEqual(followed.c.sync, original.c.sync);
      assert.deepEqual(ids(followed.c), ids(original.c));
      assert.equal(lane(followed.c, "CTRL").cur, lane(original.c, "CTRL").cur);
    }
  });
}

test("seeking inside a queued audible transition preserves the boundary and destination", async () => {
  const { c, run } = await setup();
  run(3.2);
  game(c, "G", "B");
  run(3.4);
  const pos = c.at().seconds,
    boundary = lane(c).pending.boundary;
  const file = c.saveLog();
  run(8);
  c.loadLog(file);
  c.seek(0, pos);
  await c.playPause();
  assert.equal(lane(c).pending.boundary, boundary, "audible boundary");
  c.setParameter("fps", 1);
  run(11);
  assert.deepEqual(ids(c), ["a1", "b1"]);
});

// a2's entry cue at 4 s puts its start (5.05) long before a change from a1's
// exit (9.05) is committed, with an event cue on a2's first frame.
const lateNext = (w) => {
  w.segments.get("a2").markers.AkMusicMarkerWwise[0].fPosition = "4000";
  w.segments.get("a2").tracks[0].clips.push({ trackID: "0", sourceID: "0", eventID: "SET_H", fPlayAt: "0", fBeginTrimOffset: "0" });
  w.nodes.SET_H = { type: "CAkEvent", actions: ["sh"] };
  w.nodes.sh = setState("H", "Y");
};

test("a held-back next piece that a change replaces never starts", async () => {
  const { c, run, host } = await setup(lateNext);
  run(3);
  game(c, "G", "C");
  run(12);
  assert.deepEqual(ids(c), ["a1", "c1"]);
  assert.equal(voicesOf(host, "a2").length, 0);
});

test("a held-back next piece fires no event cues", async () => {
  const { c, run } = await setup(lateNext);
  run(3);
  game(c, "G", "C");
  run(12);
  assert.equal(logged(c, /^Game event$/), false);
  assert.equal(c.sync.groups.H, "X");
});

test("a next piece's event cues fire on time while its audio loads, and it starts late part-way", async () => {
  const host = new FakeHost();
  host.notReady.add("a2");
  const { c, run } = await setup(lateNext, { host });
  run(5.5);
  assert.equal(c.sync.groups.H, "Y");
  assert.equal(voicesOf(host, "a2").length, 0);
  host.notReady.delete("a2");
  run(5.6);
  const [a2] = voicesOf(host, "a2");
  near(a2.start, 5.5, "when it was ready");
  near(a2.offset, 0.45, "part-way");
});

test("a stinger placed on a dropped next piece is dropped with it", async () => {
  const { c, run, host } = await setup((w) => {
    w.segments.get("a2").markers.AkMusicMarkerWwise.push({ id: "1001", pMarkerName: "Accent", fPosition: "2000" });
    w.nodes.PA.pStingers = {
      CAkStinger: { TriggerID: "accent", SegmentID: "d1", SyncPlayAt: { label: "NextUserMarker" }, uCueFilterHash: cueHash("Accent"), numSegmentLookAhead: "1" },
    };
  });
  run(5);
  c.inject({ type: "postTrigger", trigger: "accent" });
  assert.equal(c.timeline.engine.voices().filter((v) => v.kind === "stinger").length, 1);
  game(c, "G", "B");
  run(12);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  assert.equal(voicesOf(host, "d1").length, 0);
  assert.equal(c.records()[0].items.filter((i) => i.kind === "stinger").length, 0);
});

test("a sounding stinger finishes when its host is dropped", async () => {
  const { c, run, host } = await setup((w) => {
    w.nodes.PA.pStingers = { CAkStinger: { TriggerID: "accent", SegmentID: "d1", SyncPlayAt: { label: "Immediate" }, numSegmentLookAhead: "0" } };
  });
  run(2);
  c.inject({ type: "postTrigger", trigger: "accent" });
  run(3);
  game(c, "G", "B");
  run(6);
  const [d1] = voicesOf(host, "d1");
  assert.ok(d1 && !host.ended.includes(d1));
});

test("seeking forward inside an entry plays what would be sounding there", async () => {
  const { c, run, host } = await setup((w) => {
    w.segments.get("a1").tracks[0].clips.push({ trackID: "0", sourceID: "0", eventID: "ACCENT", fPlayAt: "6000", fBeginTrimOffset: "0" });
    w.nodes.ACCENT = { type: "CAkEvent", actions: ["tr"] };
    w.nodes.tr = action("CAkActionTrigger", { idExt: "accent" });
    w.nodes.PA.pStingers = { CAkStinger: { TriggerID: "accent", SegmentID: "d1", SyncPlayAt: { label: "Immediate" }, numSegmentLookAhead: "0" } };
  });
  run(3);
  c.seek(0, 8);
  run(3.2);
  assert.equal(voicesOf(host, "d1").length, 1, "the accent fired before the seek position is heard part-way");
  assert.ok(voicesOf(host, "d1")[0].offset > 1.5);
  c.seek(0, 5);
  run(4.5);
  assert.equal(voicesOf(host, "d1").length, 2, "cues after the seek position fire");
  near(voicesOf(host, "d1")[1].offset, 0, "from its start");
});

// A change through a transition piece, then another change while the
// transition piece plays: the first change's destination is dropped.
const bridged = (w) => {
  w.nodes.tr = { type: "CAkMusicSegment", AkMeterInfo: meter, parent: ["MUSIC"] };
  w.segments.set("tr", { ...w.segments.get("b1"), id: "tr", durationMs: 2000, markers: { AkMusicMarkerWwise: [{ id: EXIT, fPosition: "2000" }] } });
  const r = rule("PB", "NextBar");
  r.AllocTransObjectFlag = "1";
  r.AkMusicTransitionObject = {
    segmentID: "tr",
    fadeInParams: { transitionTime: "0", iFadeOffset: "0" },
    fadeOutParams: { transitionTime: "0", iFadeOffset: "0" },
    bPlayPreEntry: "1",
    bPlayPostExit: "1",
  };
  w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = r;
  w.nodes.MUSIC.pRules.AkMusicTransitionRule[1] = rule("PC", "Immediate");
};

test("a change planned during a transition piece times its history line", async () => {
  const { c, run } = await setup(bridged);
  run(3);
  game(c, "G", "B");
  run(4);
  const cur = c.timeline.engine.voices().find((v) => v.id === lane(c).cur);
  assert.equal(cur.kind, "bridge");
  game(c, "G", "C");
  run(6);
  assert.deepEqual(ids(c), ["a1", "c1"]);
  const lines = c.entries.flatMap((e) => e.history).filter((l) => "when" in l);
  assert.ok(lines.length >= 2);
  for (const l of lines) assert.ok(Number.isFinite(l.when), l.text + " at " + l.when);
  c.loadLog(c.saveLog());
});

test("a current piece whose fade ends before its exit cue stays current until the next entry cue", async () => {
  const { c, run } = await setup((w) => {
    const r = rule("a2", "ExitMarker", { fadeOut: 2000 });
    r.AkMusicTransSrcRule.iFadeOffset = "-1000";
    w.nodes.PA.pRules = { AkMusicTransitionRule: r };
  });
  run(8.5);
  assert.equal(c.at().index, 0);
  assert.deepEqual(ids(c), ["a1"]);
  run(9.2);
  assert.equal(c.at().index, 1);
  assert.equal(c.timeline.engine.snapshot().lanes[0].lastExits.a1, S(9), "exit recorded");
});

test("an immediate change as the first piece starts makes the new piece the next entry", async () => {
  const { c, run } = await setup((w) => {
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[1] = rule("PC", "Immediate");
  });
  game(c, "G", "C");
  // c1 enters once the half second before its entry cue has played.
  run(0.7);
  assert.deepEqual(ids(c), ["a1", "c1"]);
  assert.equal(lane(c).target, "PC");
});

test("a switch change while a change is pending plays the new take", async () => {
  const { c, run, host } = await setup((w) => {
    w.nodes.tb1 = { SwitchParams: { uGroupID: "S", uDefaultSwitch: "s0", arSwitchAssoc: ["s0", "s1"] } };
  });
  run(3.2);
  game(c, "G", "B");
  run(3.5);
  game(c, "S", "s1");
  assert.ok(logged(c, /^Group S/));
  run(6);
  const [b1] = voicesOf(host, "b1");
  assert.equal(b1?.takes.tb1, "1");
});

// START sets H to X five seconds in; these add a stinger four seconds in and
// stop or start the controller four seconds in.
const delayedTrigger = (w) => {
  w.nodes.START.actions.push("dt");
  w.nodes.dt = action("CAkActionTrigger", { idExt: "accent" }, "4000");
  w.nodes.PA.pStingers = { CAkStinger: { TriggerID: "accent", SegmentID: "d1", SyncPlayAt: { label: "Immediate" }, numSegmentLookAhead: "0" } };
};
const delayedLane = (kind) => (w) => {
  if (kind === "Play") w.nodes.START.actions = w.nodes.START.actions.filter((a) => a !== "p2");
  w.nodes.START.actions.push("dl");
  w.nodes.dl = action("CAkAction" + kind, { idExt: "CTRL" }, "4000");
};
const roots = (c) => c.timeline.engine.lanes().map((l) => l.root);

test("seeking forward past what was heard applies delayed state changes due before it", async () => {
  const { c, run, host } = await setup();
  run(3);
  c.seek(0, 8);
  assert.equal(c.sync.groups.H, "X");
  run(3.2);
  assert.equal(c.sync.groups.H, "X");
  assert.equal(host.syncs.at(-1).groups.H, "X", "layers told");
  assert.equal(host.syncs.at(-1).immediate, true, "without fades after a seek");
  assert.equal(c.entries[0].changes.at(-1).sync.groups.H, "X", "recorded");
});

test("seeking forward past a delayed stinger plays it part-way, as it would be sounding", async () => {
  const played = await setup(delayedTrigger);
  played.run(5);
  assert.equal(voicesOf(played.host, "d1").length, 1, "the delayed stinger plays");
  const { c, run, host } = await setup(delayedTrigger);
  run(3);
  c.seek(0, 8);
  run(3.2);
  assert.equal(voicesOf(host, "d1").length, 1);
  assert.ok(voicesOf(host, "d1")[0].offset > 3);
  const later = await setup(delayedTrigger);
  later.run(1.5);
  later.c.seek(0, 1);
  later.run(4.7);
  assert.equal(voicesOf(later.host, "d1").length, 1, "one due after the seek position still plays");
});

test("seeking forward leaves lanes as delayed play and stop actions would", async () => {
  const stop = await setup(delayedLane("Stop"));
  stop.run(3);
  assert.ok(roots(stop.c).includes("CTRL"));
  stop.c.seek(0, 8);
  stop.run(3.2);
  assert.ok(!roots(stop.c).includes("CTRL"), "stopped");
  const play = await setup(delayedLane("Play"));
  play.run(3);
  assert.ok(!roots(play.c).includes("CTRL"));
  play.c.seek(0, 8);
  play.run(3.2);
  assert.ok(roots(play.c).includes("CTRL"), "started");
});

test("seeking forward inside the heard part keeps delayed changes as heard", async () => {
  const { c, run, host } = await setup(delayedTrigger);
  run(8);
  c.seek(0, 0.5);
  run(8.2);
  const heard = voicesOf(host, "d1").length;
  c.seek(0, 6);
  assert.equal(c.sync.groups.H, "X");
  run(8.5);
  assert.equal(c.sync.groups.H, "X");
  const resumed = voicesOf(host, "d1").slice(heard);
  assert.equal(resumed.length, 1);
  assert.ok(resumed[0].offset > 1, "the sounding stinger resumes part-way, not from its start");
});

test("a paused pick on an earlier entry branches there and applies its inputs", async () => {
  const { c, run } = await setup();
  run(12);
  assert.equal(c.entries.length, 2);
  await c.pause();
  const entry0Sync = structuredClone(c.entries[0].record.sync);
  c.choose(0, "G=B");
  assert.equal(c.entries.length, 1);
  assert.equal(c.index, 0);
  assert.equal(c.entries[0].endPos, undefined);
  assert.deepEqual(c.sync, { ...entry0Sync, groups: { ...entry0Sync.groups, G: "B" } });
  assert.equal(c.phase, "paused");
});

// ── The new design ───────────────────────────────────────────────────────

const strip = (entries) =>
  entries.map(({ choices, records, shortlist, layers, ...e }) => ({ ...e, choices: [...choices.keys()], records: [...records.keys()] }));

test("re-simulating the log rebuilds the same entries, history and voice records", async () => {
  const { c, run } = await setup();
  run(3);
  c.setParameter("fps", 30);
  game(c, "I", "High");
  run(14);
  c.choose(c.index, "G=D");
  run(30);
  const again = c.derive(c.timeline.commands, c.marks, c.head);
  assert.ok(c.entries.length >= 3);
  assert.deepEqual(strip(again.record.entries), strip(c.entries));
  assert.deepEqual(again.record.sounded(c.head), c.record.sounded(c.head));
});

test("seeking back and playing on gives the same run as playing through", async () => {
  const through = await setup();
  const seeking = await setup();
  for (const s of [through, seeking]) {
    s.run(3);
    game(s.c, "G", "R");
    s.run(20);
  }
  seeking.c.seek(0, 2);
  seeking.run(48);
  through.run(30);
  const upTo = Math.min(through.c.timeline.time, seeking.c.timeline.time);
  assert.ok(upTo > S(25));
  const cut = (c) => c.entries.filter((e) => e.enteredAt < upTo).map((e) => [e.id, e.segmentId, e.record.takes]);
  assert.deepEqual(cut(seeking.c), cut(through.c));
  assert.deepEqual(seeking.c.timeline.commands, through.c.timeline.commands);
});

test("acting before the end of the log truncates what followed", async () => {
  const { c, run } = await setup();
  run(4);
  c.setParameter("fps", 10);
  run(8);
  c.setParameter("fps", 20);
  run(25);
  assert.equal(c.timeline.length, 4);
  c.seek(0, 6);
  assert.equal(c.timeline.length, 4, "a seek alone keeps the log");
  c.setParameter("fps", 15);
  assert.deepEqual(c.timeline.commands.slice(2).map((x) => x.parameters.fps), [10, 15]);
  assert.deepEqual(ids(c), ["a1"]);
  assert.equal(c.head, c.timeline.time);
});

test("a stall before anything sounds does not use up simulation time", async () => {
  const host = new FakeHost();
  host.notReady.add("a1");
  const { c, run } = await setup(null, { host });
  run(2);
  assert.equal(voicesOf(host, "a1").length, 0);
  assert.ok(c.timeline.time <= 1, "the simulation waits");
  host.notReady.delete("a1");
  run(2.5);
  const [a1] = voicesOf(host, "a1");
  near(a1.start, 2.05, "starts as if begun when ready");
  near(a1.offset, 0, "from its start");
  run(11);
  near(voicesOf(host, "a2")[0].start, 10.55, "the music runs from there");
});

test("voices reach the host per epoch: new ids after a seek, clipped to start part-way", async () => {
  const { c, host, run } = await setup();
  run(4);
  const [first] = voicesOf(host, "a1");
  c.seek(0, 2);
  const [, second] = voicesOf(host, "a1");
  assert.notEqual(first.key, second.key);
  assert.ok(host.ended.includes(first));
  near(second.offset, 2, "clipped");
  near(second.start, 4.05, "a margin after the seek");
});
