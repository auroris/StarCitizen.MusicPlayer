import test from "node:test";
import assert from "node:assert/strict";
import {
  LEAD,
  MARGIN,
  MusicEngine,
  RATE,
  cueHash,
  fromSeconds as S,
  toSeconds,
} from "../../../src/music-logic/engine/engine.ts";
import { nextGrid } from "../../../src/music-logic/engine/catalog.ts";
import { MusicTimeline } from "../../../src/music-logic/engine/timeline.ts";
import { EXIT, action, meter, rule, setState, world } from "../../helpers/music-fixtures.js";

// A run driven like a host would: small steps, every voice seen remembered.
function setup(tweak, { seed = 1, sync, step = S(0.05), before } = {}) {
  const w = world();
  tweak?.(w);
  const e = new MusicEngine({ ...w, seed });
  const log = [],
    seen = new Map();
  const look = () => {
    for (const v of e.voices()) seen.set(v.id, { ...seen.get(v.id), ...v, everCommitted: seen.get(v.id)?.everCommitted || v.committed });
  };
  const cmd = (c, at) => {
    e.command(at == null ? c : { ...c, at: S(at) });
    log.push(...e.take());
    look();
  };
  const run = (seconds) => {
    const to = S(seconds);
    while (e.time < to) {
      log.push(...e.advance(Math.min(to, e.time + step)));
      look();
    }
  };
  // Set after the event in the same batch, so these values win over its own.
  cmd({ type: "postEvent", event: "START" });
  if (sync) cmd({ type: "setGameSync", groups: sync });
  before?.(e, cmd);
  return { e, w, log, seen, cmd, run };
}
const entered = (log, root = "MUSIC") =>
  log.filter((n) => n.kind === "pieceEntered" && n.root === root && n.voiceKind === "segment").map((n) => n.segment);
const voicesOf = (seen, segment) => [...seen.values()].filter((v) => v.segment === segment);
const planned = (log, root = "MUSIC") => log.filter((n) => n.kind === "transitionPlanned" && n.root === root);
const sec = (t) => Math.round(toSeconds(t) * 1e6) / 1e6;
const game = (s, group, value, at) => s.cmd({ type: "setState", group, value }, at);
const accent = (o = {}) => (w) => {
  w.nodes.PA.pStingers = {
    CAkStinger: { TriggerID: "accent", SegmentID: "d1", numSegmentLookAhead: 0, ...o },
  };
};

test("the time base is integer samples and grid points are exact", () => {
  assert.equal(RATE, 48000);
  assert.equal(MARGIN, 2400);
  assert.equal(LEAD, 48000);
  assert.equal(S(9.05), 434400);
  assert.equal(nextGrid(96000, 50400, 146400), 146400, "a point exactly at lo counts");
  assert.equal(nextGrid(96000, 50400, 146401), 242400);
  assert.equal(nextGrid(1000 / 3, 0, 333), 333);
  assert.equal(nextGrid(1000 / 3, 0, 334), 667, "fractional units round per point");
});

test("playlist pieces chain with the next entry cue on the current exit cue", () => {
  const s = setup();
  s.run(10);
  const [a1] = voicesOf(s.seen, "a1"),
    [a2] = voicesOf(s.seen, "a2");
  assert.equal(a1.start, S(0.05), "first piece starts a margin after the event");
  assert.equal(a2.start + S(0.5), a1.start + S(9), "entry on exit");
  assert.equal(a2.entryAt, a1.exitAt);
  assert.ok(voicesOf(s.seen, "cl").every((v) => v.silent), "the logic lane is silent");
  assert.ok(!a1.silent);
  assert.deepEqual(entered(s.log), ["a1", "a2"]);
  assert.equal(s.log.find((n) => n.kind === "pieceEntered" && n.segment === "a2").playlist, true);
});

test("playlist fades follow the source exit and incoming pre-entry", () => {
  const s = setup((w) => {
    const r = rule("a2", "ExitMarker", { fadeOut: 500, fadeIn: 500 });
    r.AkMusicTransSrcRule.iFadeOffset = 500;
    r.AkMusicTransDstRule.iFadeOffset = -500;
    w.nodes.PA.pRules = { AkMusicTransitionRule: r };
  });
  s.run(9.3);
  const [a1] = voicesOf(s.seen, "a1"),
    [a2] = voicesOf(s.seen, "a2");
  assert.equal(a1.points.at(-1)[0], S(9.55), "source fade ends after exit");
  assert.equal(a1.stopAt, S(9.55), "source stops at fade end");
  assert.equal(a2.points.at(-1)[0], S(9.05), "destination fade ends at entry");
  assert.equal(a2.points[0][1], 0);
});

test("source sync types find their boundary in the current piece, then the queued one", () => {
  const cases = [
    ["Immediate", {}, 3.25],
    ["NextBeat", {}, 3.55],
    ["NextBar", {}, 5.05],
    ["NextGrid", {}, 4.05],
    ["NextMarker", {}, 4.05, "ToHigher"],
    ["NextUserMarker", { filter: cueHash("ToHigher") }, 4.05, "ToHigher"],
    ["ExitMarker", {}, 9.05],
  ];
  for (const [sync, o, at, cue = null] of cases) {
    const s = setup((w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = rule("PB", sync, o)));
    s.run(3.2);
    game(s, "G", "B");
    const [p] = planned(s.log);
    assert.equal(p.sync, sync);
    assert.equal(p.boundary, S(at), sync);
    assert.equal(p.cue, cue, sync);
    assert.equal(p.fallback, false, sync);
    s.run(at + 0.2);
    assert.deepEqual(entered(s.log), ["a1", "b1"], sync);
    assert.equal(voicesOf(s.seen, "b1")[0].entryAt, S(at), sync);
  }
  const s = setup((w) => {
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = rule("PB", "NextUserMarker", { filter: cueHash("ToLower") });
  });
  s.run(3.2);
  game(s, "G", "B");
  const [p] = planned(s.log);
  assert.equal(p.fallback, true, "no matching cue left: the available boundary");
  assert.equal(p.boundary, S(28.05), "the queued piece's exit");
});

test("a game event moving the music cuts the source at the bar", () => {
  const s = setup();
  s.run(3.2);
  game(s, "G", "B");
  s.run(5.3);
  assert.deepEqual(entered(s.log), ["a1", "b1"]);
  const [a1] = voicesOf(s.seen, "a1");
  assert.equal(a1.stopAt, S(5.05));
  assert.ok(s.log.some((n) => n.kind === "transitionCommitted" && n.boundary === S(5.05)));
});

test("transition fades: a grid change with a source offset and a zero-offset fade", () => {
  const offset = setup((w) => {
    const r = rule("PB", "NextGrid", { fadeOut: 2000 });
    r.AkMusicTransSrcRule.iFadeOffset = 2000;
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = r;
  });
  offset.run(3.2);
  game(offset, "G", "B");
  offset.run(4.5);
  let [a1] = voicesOf(offset.seen, "a1");
  assert.equal(a1.points.at(-17)[0], S(4.05), "fade begins at handoff");
  assert.equal(a1.stopAt, S(6.05), "fade ends at the offset");
  const plain = setup((w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = rule("PB", "NextBar", { fadeOut: 1000 })));
  plain.run(3.2);
  game(plain, "G", "B");
  plain.run(4.4);
  [a1] = voicesOf(plain.seen, "a1");
  assert.equal(a1.stopAt, S(5.05), "stop on the bar");
  assert.equal(a1.points.at(-17)[0], S(4.05), "fade starts before the bar");
});

test("a source rule without post-exit cuts at the exit cue; with it the outro plays", () => {
  const s = setup();
  s.run(3.2);
  game(s, "G", "C");
  s.run(14);
  const [a1] = voicesOf(s.seen, "a1"),
    [c1] = voicesOf(s.seen, "c1");
  assert.equal(a1.stopAt, a1.endAt, "post-exit plays under the next piece");
  assert.equal(c1.entryAt, S(9.05));
  assert.equal(c1.start, S(8.55), "pre-entry overlaps");
  const cut = setup((w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[1].AkMusicTransSrcRule.bPlayPostExit = 0));
  cut.run(3.2);
  game(cut, "G", "C");
  cut.run(14);
  assert.equal(voicesOf(cut.seen, "a1")[0].stopAt, S(9.05));
});

test("LastExitTime returns to where the source was left", () => {
  const s = setup((w) => {
    w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(rule("PA", "Immediate", { entry: "LastExitTime" }));
  });
  s.run(3.2);
  game(s, "G", "B");
  s.run(6);
  game(s, "G", "A");
  s.run(7);
  assert.deepEqual(entered(s.log), ["a1", "b1", "a1"]);
  const back = voicesOf(s.seen, "a1").at(-1);
  assert.equal(back.offset, S(5), "resumes at last exit");
  assert.equal(back.start, S(6.05));
});

test("a first LastExitTime visit aligns the destination entry cue", () => {
  const s = setup((w) => {
    w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(rule("PC", "NextGrid", { entry: "LastExitTime" }));
  });
  s.run(2.2);
  game(s, "G", "C");
  s.run(3.5);
  assert.deepEqual(entered(s.log), ["a1", "c1"]);
  const [c1] = voicesOf(s.seen, "c1");
  assert.equal(c1.entryAt - c1.origin, S(0.5));
});

test("destination entry types: same time, matching cue name and random marker", () => {
  const same = setup((w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = rule("PB", "NextBar", { entry: "SameTime" })));
  same.run(3.2);
  game(same, "G", "B");
  same.run(6);
  const [b1] = voicesOf(same.seen, "b1");
  assert.equal(b1.start, S(5.05));
  assert.equal(b1.offset, S(5), "the source's position");
  const marks = (w, names) => {
    w.segments.get("d1").markers.AkMusicMarkerWwise.push(
      ...names.map(([name, at], i) => ({ id: "d" + i, pMarkerName: name, fPosition: at })),
    );
  };
  // "Match source cue name" narrows a random cue to the one named like the
  // cue the source left at, after a next-cue or a next-custom-cue exit.
  for (const [sync, filter] of [["NextUserMarker", cueHash("ToHigher")], ["NextMarker", 0]])
    for (const seed of [1, 2, 3, 4]) {
      const match = setup((w) => {
        marks(w, [["ToLower", 1000], ["ToHigher", 2000], ["Other", 3000]]);
        const r = rule("PD", sync, { filter, entry: "RandomUserMarker" });
        r.AkMusicTransDstRule.bDestMatchSourceCueName = 1;
        w.nodes.MUSIC.pRules.AkMusicTransitionRule[2] = r;
      }, { seed });
      match.run(3.2);
      game(match, "G", "D");
      match.run(4.5);
      const [d1] = voicesOf(match.seen, "d1");
      assert.equal(d1.start, S(4.05), sync);
      assert.equal(d1.offset, S(2), sync + ": enters at the cue named like the source's");
    }
  const plain = setup((w) => {
    marks(w, [["ToHigher", 2000]]);
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[2].AkMusicTransDstRule.bDestMatchSourceCueName = 1;
  });
  plain.run(3.2);
  game(plain, "G", "D");
  plain.run(4.5);
  assert.equal(voicesOf(plain.seen, "d1")[0].offset, 0, "an entry-cue destination is not a random cue: it enters at its entry cue");
  const offsets = new Set();
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const s = setup((w) => {
      marks(w, [["X", 1000], ["X", 2000], ["X", 3000]]);
      w.nodes.MUSIC.pRules.AkMusicTransitionRule[2] = rule("PD", "Immediate", { entry: "RandomUserMarker" });
    }, { seed });
    s.run(3.2);
    game(s, "G", "D");
    s.run(4);
    const [d] = voicesOf(s.seen, "d1");
    assert.ok([S(1), S(2), S(3)].includes(d.offset));
    offsets.add(d.offset);
  }
  assert.ok(offsets.size > 1, "the marker is drawn");
});

test("a transition segment plays between source and destination with its fades", () => {
  const s = setup((w) => {
    w.nodes.tr = { type: "CAkMusicSegment", AkMeterInfo: meter, parent: ["MUSIC"] };
    w.segments.set("tr", {
      ...w.segments.get("b1"),
      id: "tr",
      durationMs: 2000,
      markers: { AkMusicMarkerWwise: [{ id: EXIT, fPosition: 2000 }] },
    });
    const r = rule("PB", "NextBar");
    r.AllocTransObjectFlag = 1;
    r.AkMusicTransitionObject = {
      segmentID: "tr",
      fadeInParams: { transitionTime: 500, iFadeOffset: 0 },
      fadeOutParams: { transitionTime: 0, iFadeOffset: 0 },
      bPlayPreEntry: 1,
      bPlayPostExit: 1,
    };
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = r;
  });
  s.run(3.2);
  game(s, "G", "B");
  const [p] = planned(s.log);
  assert.equal(p.bridge, "tr");
  s.run(8);
  const [tr] = voicesOf(s.seen, "tr"),
    [b1] = voicesOf(s.seen, "b1");
  assert.equal(tr.kind, "bridge");
  assert.equal(tr.start, S(5.05));
  assert.equal(tr.points.at(-1)[0], S(5.55), "bridge fade-in");
  assert.equal(b1.entryAt, S(7.05), "destination on the bridge's exit");
  assert.deepEqual(entered(s.log), ["a1", "b1"], "a bridge is not a music piece");
  assert.ok(s.log.some((n) => n.kind === "pieceEntered" && n.voiceKind === "bridge" && n.transition));
  assert.equal(s.e.stats()["transition segment"], 1);
});

test("a change planned while a transition segment plays drops the first destination", () => {
  const s = setup((w) => {
    w.nodes.tr = { type: "CAkMusicSegment", AkMeterInfo: meter, parent: ["MUSIC"] };
    w.segments.set("tr", {
      ...w.segments.get("b1"),
      id: "tr",
      durationMs: 2000,
      markers: { AkMusicMarkerWwise: [{ id: EXIT, fPosition: 2000 }] },
    });
    const r = rule("PB", "NextBar");
    r.AllocTransObjectFlag = 1;
    r.AkMusicTransitionObject = {
      segmentID: "tr",
      fadeInParams: { transitionTime: 0, iFadeOffset: 0 },
      fadeOutParams: { transitionTime: 0, iFadeOffset: 0 },
      bPlayPreEntry: 1,
      bPlayPostExit: 1,
    };
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = r;
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[1] = rule("PC", "Immediate");
  });
  s.run(3);
  game(s, "G", "B");
  s.run(4);
  assert.equal(s.e.voices().find((v) => v.id === s.e.lanes()[0].cur).kind, "bridge");
  game(s, "G", "C");
  s.run(6);
  assert.deepEqual(entered(s.log), ["a1", "c1"]);
  assert.equal(voicesOf(s.seen, "b1").length, 1);
  assert.ok(!voicesOf(s.seen, "b1")[0].everCommitted || voicesOf(s.seen, "b1")[0].start > S(4));
  assert.ok(!s.e.voices().some((v) => v.segment === "b1"));
});

test("stingers use the host grid and respect their cooldown", () => {
  const s = setup(accent({ SyncPlayAt: { label: "NextGrid" }, DontRepeatTime: 3000 }));
  s.run(2.2);
  s.cmd({ type: "postTrigger", trigger: "accent" });
  s.cmd({ type: "postTrigger", trigger: "accent" });
  s.run(3.7);
  s.cmd({ type: "postTrigger", trigger: "accent" });
  s.run(4);
  const stingers = voicesOf(s.seen, "d1");
  assert.equal(stingers.length, 1);
  assert.equal(stingers[0].kind, "stinger");
  assert.equal(stingers[0].start, S(3.05), "entry placed on the grid");
  assert.deepEqual(entered(s.log), ["a1"]);
});

test("a filtered stinger cue in the next segment requires look-ahead", () => {
  for (const lookAhead of [0, 1]) {
    const s = setup((w) => {
      w.segments.get("a2").markers.AkMusicMarkerWwise.push({ id: 1001, pMarkerName: "Accent", fPosition: 2000 });
      accent({ SyncPlayAt: { label: "NextUserMarker" }, uCueFilterHash: cueHash("Accent"), numSegmentLookAhead: lookAhead })(w);
    });
    s.run(7);
    s.cmd({ type: "postTrigger", trigger: "accent" });
    const stingers = voicesOf(s.seen, "d1");
    assert.equal(stingers.length, lookAhead);
    if (lookAhead) assert.equal(stingers[0].start, S(10.55), "uses the matching next-segment marker");
  }
});

test("a stinger on a dropped next piece goes with it; a sounding one finishes", () => {
  const dropped = setup((w) => {
    w.segments.get("a2").markers.AkMusicMarkerWwise.push({ id: 1001, pMarkerName: "Accent", fPosition: 2000 });
    accent({ SyncPlayAt: { label: "NextUserMarker" }, uCueFilterHash: cueHash("Accent"), numSegmentLookAhead: 1 })(w);
  });
  dropped.run(5);
  dropped.cmd({ type: "postTrigger", trigger: "accent" });
  assert.equal(dropped.e.voices().filter((v) => v.kind === "stinger").length, 1);
  game(dropped, "G", "B");
  dropped.run(12);
  assert.deepEqual(entered(dropped.log), ["a1", "b1"]);
  assert.ok(!voicesOf(dropped.seen, "d1").some((v) => v.everCommitted));
  assert.ok(!dropped.e.voices().some((v) => v.segment === "d1"));
  const sounding = setup(accent({ SyncPlayAt: { label: "Immediate" } }));
  sounding.run(2);
  sounding.cmd({ type: "postTrigger", trigger: "accent" });
  sounding.run(3);
  game(sounding, "G", "B");
  sounding.run(6);
  const d1 = sounding.e.voices().find((v) => v.segment === "d1");
  assert.ok(d1, "still there");
  assert.equal(d1.stopAt, S(10.05), "plays to its end");
});

test("delayed effects of an event happen at their own time", () => {
  const s = setup();
  s.run(4.9);
  assert.equal(s.e.gameSync().groups.H, undefined);
  s.run(5.1);
  assert.equal(s.e.gameSync().groups.H, "X");
  const change = s.log.find((n) => n.kind === "gameSyncChanged" && n.changes.some((c) => c.id === "H"));
  assert.equal(change.at, S(5));
  assert.deepEqual(change.source, { type: "delayed", event: "START" });
  assert.deepEqual(change.changes, [{ type: "group", id: "H", before: null, after: "X" }]);
});

test("an event cue in the logic lane changes a state that moves the music", () => {
  const s = setup();
  s.run(1.2);
  game(s, "I", "High");
  const [p] = planned(s.log, "CTRL");
  assert.equal(p.boundary, S(3.05));
  assert.equal(p.cue, "ToHigher");
  s.run(3);
  assert.equal(s.e.gameSync().groups.G, "A", "not before the controller's cue");
  s.run(3.3);
  assert.equal(s.e.gameSync().groups.G, "B");
  const fired = s.log.find((n) => n.kind === "cueFired");
  assert.equal(fired.event, "SET_B");
  assert.equal(fired.at, S(3.05));
  s.run(5.3);
  assert.deepEqual(entered(s.log), ["a1", "b1"]);
  assert.deepEqual(entered(s.log, "CTRL").slice(-1), ["ch1"]);
});

// a2's entry cue at 4 s puts its start (5.05) long before a change from a1's
// exit (9.05) is committed, with an event cue on a2's first frame.
const lateNext = (w) => {
  w.segments.get("a2").markers.AkMusicMarkerWwise[0].fPosition = 4000;
  w.segments.get("a2").tracks[0].clips.push({ trackID: 0, sourceID: 0, eventID: "SET_H", fPlayAt: 0, fBeginTrimOffset: 0 });
  w.nodes.SET_H = { type: "CAkEvent", actions: ["sh"] };
  w.nodes.sh = setState("H", "Y");
};

test("a held-back next piece that a change replaces never starts and fires no cues", () => {
  const s = setup(lateNext);
  s.run(3);
  game(s, "G", "C");
  s.run(5.5);
  const a2 = s.e.voices().find((v) => v.segment === "a2");
  assert.equal(a2.committed, false, "past its start, not committed");
  s.run(12);
  assert.deepEqual(entered(s.log), ["a1", "c1"]);
  assert.ok(!voicesOf(s.seen, "a2").some((v) => v.everCommitted));
  assert.equal(s.e.gameSync().groups.H, "X");
  assert.ok(!s.log.some((n) => n.kind === "cueFired"));
});

test("a next piece's event cues fire at its start", () => {
  const s = setup(lateNext);
  s.run(5.5);
  assert.equal(s.e.gameSync().groups.H, "Y");
  assert.equal(s.log.find((n) => n.kind === "cueFired").at, S(5.05));
});

test("a current piece whose fade ends before its exit cue stays current until the next entry cue", () => {
  const s = setup((w) => {
    const r = rule("a2", "ExitMarker", { fadeOut: 2000 });
    r.AkMusicTransSrcRule.iFadeOffset = -1000;
    w.nodes.PA.pRules = { AkMusicTransitionRule: r };
  });
  s.run(8.5);
  const cur = () => s.e.voices().find((v) => v.id === s.e.lanes()[0].cur).segment;
  assert.equal(cur(), "a1");
  assert.equal(voicesOf(s.seen, "a1")[0].stopAt, S(8.05));
  s.run(9.2);
  assert.equal(cur(), "a2");
  assert.equal(s.e.snapshot().lanes[0].lastExits.a1, S(9), "exit recorded");
});

test("a change whose sync point lies in the queued next piece lets that piece enter first", () => {
  const s = setup((w) => {
    w.segments.get("a2").markers.AkMusicMarkerWwise.push({ id: "a2m", fPosition: 900, pMarkerName: "X" });
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = rule("PB", "NextUserMarker");
  });
  s.run(4.15);
  game(s, "G", "B");
  assert.equal(planned(s.log)[0].boundary, S(9.45), "a2's marker, after a1's last");
  s.run(9.2);
  const cur = () => s.e.voices().find((v) => v.id === s.e.lanes()[0].cur);
  assert.equal(cur().segment, "a2");
  assert.equal(s.e.snapshot().lanes[0].lastExits.a1, S(9), "a1 left at a2's entry cue");
  s.run(10);
  assert.equal(cur().segment, "b1");
  const at = s.log.filter((n) => n.kind === "pieceEntered" && n.root === "MUSIC").map((n) => [n.segment, sec(n.at)]);
  assert.deepEqual(at.slice(1), [["a2", 9.05], ["b1", 9.45]]);
});

test("a committed destination whose lead-in sounds ends where a later change leaves before it enters", () => {
  // To C at the next bar, to B at the exit cue. c1's three-second lead-in
  // puts the change to C past a1's last bar, on a2's first (11.05), and
  // starts sounding at 8.05; the change to B then leaves at a1's exit cue
  // (9.05), before c1 is ever entered.
  const s = setup((w) => {
    w.segments.get("c1").markers.AkMusicMarkerWwise[0].fPosition = 3000;
    w.nodes.MUSIC.pRules.AkMusicTransitionRule = [rule("PC", "NextBar"), rule("PB", "ExitMarker")];
  });
  s.run(6.5);
  game(s, "G", "C");
  assert.equal(planned(s.log)[0].boundary, S(11.05), "the first bar that leaves the lead-in its time");
  s.run(8.5);
  const lead = () => s.e.voices().find((v) => v.segment === "c1");
  assert.ok(lead().committed && lead().start === S(8.05), "c1's lead-in is sounding");
  game(s, "G", "B");
  assert.equal(planned(s.log)[1].boundary, S(9.05), "a1's exit cue, ahead of the first change");
  s.run(9);
  assert.equal(lead().stopAt, S(9.05), "c1 ends where the music leaves for b1");
  assert.deepEqual(lead().points.at(-1), [S(9.05), 0, true]);
  s.run(12);
  assert.deepEqual(entered(s.log), ["a1", "b1"], "c1 and a2 are never entered");
  const sounding = s.e.voices().filter((v) => v.lane === s.e.lanes()[0].id && v.start <= s.e.time && v.stopAt > s.e.time);
  assert.deepEqual(sounding.map((v) => v.segment), ["b1"], "one piece plays");
});

test("a destination enters at its entry cue though the source has stopped before it", () => {
  const s = setup((w) => {
    const r = rule("PB", "NextBar", { fadeOut: 1000 });
    r.AkMusicTransSrcRule.iFadeOffset = -1000;
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = r;
  });
  s.run(2);
  game(s, "G", "B");
  assert.equal(planned(s.log)[0].boundary, S(5.05));
  s.run(4.5);
  assert.equal(voicesOf(s.seen, "a1")[0].stopAt, S(4.05), "the source has faded out");
  assert.equal(s.e.lanes()[0].cur, null, "b1 is not current before it is entered");
  s.run(6);
  const b1 = s.log.find((n) => n.kind === "pieceEntered" && n.segment === "b1");
  assert.equal(b1.at, S(5.05));
  assert.equal(b1.entryAt, S(5.05));
});

test("an immediate change as the first piece starts cuts it at the boundary", () => {
  const s = setup((w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[1] = rule("PC", "Immediate")));
  game(s, "G", "C", 0.01);
  s.run(0.7);
  const [a1] = voicesOf(s.seen, "a1"),
    [c1] = voicesOf(s.seen, "c1");
  // c1's half second before its entry cue plays first, from a margin on.
  assert.equal(c1.start, S(0.06));
  assert.equal(c1.entryAt, S(0.56));
  assert.equal(a1.stopAt, S(0.56));
  const cur = s.e.voices().find((v) => v.id === s.e.lanes()[0].cur);
  assert.equal(cur.segment, "c1");
  assert.equal(s.e.snapshot().lanes[0].lastExits.a1, S(0.51));
  assert.equal(s.e.stats()["started late"], undefined, "nothing of it is skipped");
});

test("switch tracks follow the game sync until their piece is committed", () => {
  const s = setup((w) => {
    w.nodes.tb1 = { SwitchParams: { uGroupID: "S", uDefaultSwitch: "s0", arSwitchAssoc: ["s0", "s1"] } };
  });
  s.run(3.2);
  game(s, "G", "B");
  assert.deepEqual(s.e.voices().find((v) => v.segment === "b1").takes, { tb1: 0 });
  game(s, "S", "s1", 3.5);
  assert.deepEqual(s.e.voices().find((v) => v.segment === "b1").takes, { tb1: 1 });
  s.run(4.5);
  game(s, "S", "s0");
  s.run(6);
  const b1 = voicesOf(s.seen, "b1")[0];
  assert.equal(b1.takes.tb1, 1, "frozen once committed");
  assert.deepEqual(b1.sync.groups, { G: "B", I: "Low", S: "s0", H: "X" }, "the sync it entered under");
});

test("sequence tracks step their counter, which is engine state", () => {
  const s = setup((w) => {
    const track = w.segments.get("b1").tracks[0];
    track.trackType = { label: "Sequence" };
    track.clips.push({ ...track.clips[0], trackID: 1, sourceID: "m2" });
  }, { sync: { G: "B" } });
  s.run(30);
  const takes = voicesOf(s.seen, "b1").map((v) => v.takes.tb1);
  assert.deepEqual(takes.slice(0, 4), [0, 1, 0, 1]);
  // The counter counts the pieces committed, not the one queued after them.
  assert.equal(s.e.snapshot().sequences.tb1, voicesOf(s.seen, "b1").filter((v) => v.everCommitted).length);
});

test("a sequence track steps only for pieces that play, not for changes foreseen and called off", () => {
  const s = setup((w) => {
    const track = w.segments.get("b1").tracks[0];
    track.trackType = { label: "Sequence" };
    track.clips.push({ ...track.clips[0], trackID: 1, sourceID: "m2" });
  });
  s.run(2);
  for (let i = 0; i < 3; i++) {
    game(s, "G", "B");
    game(s, "G", "A");
  }
  assert.deepEqual(s.e.snapshot().sequences, {}, "planned and cancelled changes use no step");
  game(s, "G", "B");
  assert.equal(s.e.voices().find((v) => v.segment === "b1").takes.tb1, 0, "foreseen as it will play");
  s.run(20);
  const played = voicesOf(s.seen, "b1").filter((v) => v.everCommitted);
  assert.deepEqual(played.map((v) => v.takes.tb1).slice(0, 3), [0, 1, 0]);
  assert.equal(s.e.snapshot().sequences.tb1, played.length);
});

test("random playlists and takes are reproducible from the seed", () => {
  const play = (seed) => {
    const s = setup(null, { seed, sync: { G: "R" } });
    s.run(30);
    return voicesOf(s.seen, "r1").concat(voicesOf(s.seen, "r2"), voicesOf(s.seen, "r3"))
      .sort((a, b) => a.start - b.start)
      .map((v) => [v.segment, v.start, v.takes]);
  };
  const first = play(7);
  assert.ok(first.length >= 7);
  assert.ok(new Set(first.map((x) => x[0])).size > 1, "it is random");
  assert.deepEqual(play(7), first, "same seed, same run");
  const others = [1, 2, 3, 4].map(play);
  assert.ok(others.some((o) => JSON.stringify(o) !== JSON.stringify(first)), "a different seed can differ");
});

test("jumping to a playlist item starts the destination there", () => {
  const jump = (type) => {
    const s = setup((w) => {
      const items = w.nodes.PA.pPlayList[0].AkMusicRanSeqPlaylistItem.pPlayList.AkMusicRanSeqPlaylistItem;
      items.forEach((item, i) => (item.playlistItemID = 100 + i));
      const r = rule("PA", "Immediate");
      r.AkMusicTransDstRule.uJumpToID = 101;
      r.AkMusicTransDstRule.eJumpToType = { label: type };
      w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(r);
    }, { sync: { G: "B" } });
    s.run(2);
    game(s, "G", "A");
    s.run(40);
    return s;
  };
  const s = jump("SpecificItem");
  assert.deepEqual(entered(s.log).slice(0, 3), ["b1", "a2", "a1"]);
  // Also as START first resolves to A: the Any rule's source matches nothing.
  assert.equal(s.e.stats()["jump to item"], 2);
  const start = jump("StartOfPlaylist");
  assert.deepEqual(entered(start.log).slice(0, 3), ["b1", "a1", "a2"], "the item id only counts for a specific item");
  assert.equal(start.e.stats()["jump to item"], undefined);
});

test("a jump counts when its change commits, however often it is planned", () => {
  const s = setup((w) => {
    const items = w.nodes.PA.pPlayList[0].AkMusicRanSeqPlaylistItem.pPlayList.AkMusicRanSeqPlaylistItem;
    items.forEach((item, i) => (item.playlistItemID = 100 + i));
    const r = rule("PA", "ExitMarker");
    r.AkMusicTransDstRule.uJumpToID = 101;
    r.AkMusicTransDstRule.eJumpToType = { label: "SpecificItem" };
    w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(r);
  }, { sync: { G: "B" } });
  s.run(2);
  const counts = () => s.log.filter((n) => n.kind === "count" && /jump/.test(n.what)).map((n) => n.what);
  const before = counts();
  assert.deepEqual(before, ["jump to item"], "the lane's start, taken at once");
  // Planned, given up, planned again and replaced: none of it is taken yet.
  for (const value of ["A", "B", "A", "C", "A"]) game(s, "G", value);
  assert.equal(planned(s.log).length, 4);
  assert.deepEqual(counts(), before, "planning counts nothing");
  s.run(12);
  assert.ok(s.log.some((n) => n.kind === "transitionCommitted" && n.target === "PA"));
  assert.deepEqual(counts(), [...before, "jump to item"], "the committed change counts once");
  assert.equal(s.e.stats()["jump to item"], 2);
});

test("play, stop and seek actions; non-music plays are counted", () => {
  const s = setup((w) => {
    w.nodes.STOPCTRL = { type: "CAkEvent", actions: ["st", "sk", "pn"] };
    w.nodes.st = action("CAkActionStop", { idExt: "CTRL" });
    w.nodes.sk = action("CAkActionSeek", { idExt: "MUSIC" });
    w.nodes.pn = action("CAkActionPlay", { idExt: "nothing" });
  });
  s.run(1);
  s.cmd({ type: "postEvent", event: "STOPCTRL" });
  assert.deepEqual(s.e.lanes().map((l) => l.root), ["MUSIC"]);
  assert.ok(s.log.some((n) => n.kind === "laneStopped" && n.root === "CTRL" && n.reason === "stop"));
  assert.equal(s.e.stats()["seek skipped"], 1);
  assert.equal(s.e.stats()["non-music play skipped"], 1);
  assert.ok(!s.e.voices().some((v) => v.root === "CTRL"));
});

test("an event that stops a lane and starts one resolves the new lane", () => {
  const s = setup((w) => {
    w.nodes.RESTART = { type: "CAkEvent", actions: ["st", "pc"] };
    w.nodes.st = action("CAkActionStop", { idExt: "CTRL" });
    w.nodes.pc = action("CAkActionPlay", { idExt: "CTRL" });
  });
  s.run(1);
  s.cmd({ type: "postEvent", event: "RESTART" });
  s.run(2);
  assert.ok(s.log.some((n) => n.kind === "laneStopped" && n.root === "CTRL"));
  assert.deepEqual(entered(s.log, "CTRL"), ["cl", "cl"], "the restarted lane plays again");
  assert.equal(s.e.lanes().find((l) => l.root === "CTRL").target, "PL");
});

test("an immediate change to a same-time destination shares the playing piece's position", () => {
  const s = setup((w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = rule("PB", "Immediate", { entry: "SameTime" })));
  s.run(3.2);
  game(s, "G", "B");
  s.run(4);
  const [b1] = voicesOf(s.seen, "b1");
  assert.equal(b1.start, S(3.25));
  assert.equal(b1.offset, S(3.2), "a1's position at the boundary");
});

// A rule with fades placed around its sync point: the source's fade-out
// ends `after` ms past it, the destination's fade-in starts `before` ms ahead.
const crossfade = (dst, sync, { out = 1000, after = 500, fadeIn = 300, before = 300, ...o } = {}) => {
  const r = rule(dst, sync, { fadeOut: out, fadeIn, ...o });
  r.AkMusicTransSrcRule.iFadeOffset = after;
  r.AkMusicTransDstRule.iFadeOffset = -before;
  return r;
};

test("an immediate change comes later by the part of its fades before the sync point, which start at once", () => {
  const s = setup((w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = crossfade("PB", "Immediate", { entry: "SameTime" })));
  s.run(3.2);
  game(s, "G", "B");
  const [p] = planned(s.log);
  assert.equal(p.boundary, S(3.75), "a margin, and the half second the fade-out has before the sync point");
  assert.equal(p.startAt, S(3.25), "the first of it a margin from now");
  s.run(5);
  const [a1] = voicesOf(s.seen, "a1"),
    [b1] = voicesOf(s.seen, "b1");
  assert.equal(a1.points.find(([, g]) => g < 1)[0] > S(3.25), true, "still at full gain when the change is decided");
  assert.deepEqual(a1.points.filter(([t]) => t === S(3.25)), [[S(3.25), 1, true]], "the fade-out starts there");
  assert.equal(a1.stopAt, S(4.25));
  // The destination is at the source's position all along: it starts where
  // its fade-in does and is at full gain on the sync point.
  assert.equal(b1.start, S(3.45));
  assert.equal(b1.offset, S(3.4), "a1's position then");
  assert.equal(b1.entryAt, S(3.75));
  assert.deepEqual(b1.points[0], [S(3.45), 0, true]);
  assert.deepEqual(b1.points.at(-1), [S(3.75), 1, false]);
  assert.equal(s.log.find((n) => n.kind === "pieceEntered" && n.segment === "b1").at, S(3.75));
});

test("a change is made at the first sync point that leaves what it plays before it the time", () => {
  const at = (r, when = 3.2) => {
    const s = setup((w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = r));
    s.run(when);
    game(s, "G", "B");
    return planned(s.log)[0];
  };
  assert.equal(at(crossfade("PB", "Immediate", { after: 1000, fadeIn: 500, before: 0 })).boundary, S(3.25), "nothing before the sync point");
  assert.equal(at(crossfade("PB", "Immediate", { out: 0, after: 0, fadeIn: 0, before: 500 })).boundary, S(3.25), "an offset without a fade");
  // Beats at 3.55 and 4.05, bars at 5.05 and 7.05: the fade-out starts half a second ahead.
  assert.equal(at(rule("PB", "NextBeat")).boundary, S(3.55));
  const beat = at(crossfade("PB", "NextBeat"));
  assert.equal(beat.boundary, S(4.05), "the beat after: the next one comes too soon");
  assert.equal(beat.startAt, S(3.55));
  assert.equal(at(crossfade("PB", "NextBar")).boundary, S(5.05), "a bar with the time to spare");
  assert.equal(at(crossfade("PB", "NextBar"), 4.8).boundary, S(7.05), "and one without");
  // At the exit cue (9.05) or not in this piece: the queued one's is next.
  assert.equal(at(crossfade("PB", "ExitMarker"), 8.4).boundary, S(9.05));
  const late = at(crossfade("PB", "ExitMarker"), 8.8);
  assert.equal(late.boundary, S(28.05), "a2's exit cue");
  assert.equal(late.fallback, false);
});

test("a piece entered part-way starts where its fade-in does", () => {
  const s = setup((w) => {
    w.segments.get("b1").markers.AkMusicMarkerWwise.push({ id: "b1x", pMarkerName: "X", fPosition: 3000 });
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = crossfade("PB", "Immediate", { out: 0, after: 0, fadeIn: 1000, before: 1000, entry: "RandomUserMarker" });
  });
  s.run(3.2);
  game(s, "G", "B");
  assert.equal(planned(s.log)[0].boundary, S(4.25), "a margin and the second its fade-in takes");
  s.run(5);
  const [b1] = voicesOf(s.seen, "b1");
  assert.equal(b1.start, S(3.25));
  assert.equal(b1.offset, S(2), "a second before its cue at 3 s");
  assert.equal(b1.entryAt, S(4.25));
  assert.deepEqual(b1.points[0], [S(3.25), 0, true]);
  assert.deepEqual(b1.points.at(-1), [S(4.25), 1, false]);
});

test("a same-time destination near the piece's start waits for its whole fade-in", () => {
  const s = setup((w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = crossfade("PB", "Immediate", { out: 0, after: 0, fadeIn: 1000, before: 1000, entry: "SameTime" })));
  s.run(0.2);
  game(s, "G", "B");
  // a1 is 0.15 s in: the destination has less behind it than the fade-in takes.
  assert.equal(planned(s.log)[0].boundary, S(1.25));
  s.run(2);
  const [b1] = voicesOf(s.seen, "b1");
  assert.equal(b1.start, S(0.25));
  assert.equal(b1.offset, S(0.2));
  assert.deepEqual(b1.points[0], [S(0.25), 0, true]);
  assert.equal(s.e.stats()["started late"], undefined);
});

test("a destination entered at its entry cue fades in over what pre-entry it has", () => {
  const s = setup((w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[1] = crossfade("PC", "Immediate", { out: 0, after: 0, fadeIn: 2000, before: 2000 })));
  s.run(3.2);
  game(s, "G", "C");
  assert.equal(planned(s.log)[0].boundary, S(3.75), "c1 has half a second before its entry cue, not two");
  s.run(5);
  const [c1] = voicesOf(s.seen, "c1");
  assert.equal(c1.start, S(3.25));
  assert.equal(c1.entryAt, S(3.75));
  assert.equal(c1.points[0][0], S(3.25));
  assert.ok(c1.points[0][1] > 0.7 && c1.points[0][1] < 1, "three quarters into its fade-in");
  assert.deepEqual(c1.points.at(-1), [S(3.75), 1, false]);
  assert.equal(s.e.stats()["started late"], undefined);
});

test("a same-time destination the source has outrun is entered at its entry cue, counted once", () => {
  const s = setup((w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = crossfade("PB", "Immediate", { entry: "SameTime" })));
  s.run(8.4);
  game(s, "G", "B");
  // a1 is 8.85 s in at the sync point; b1's exit cue is at 8 s.
  assert.equal(planned(s.log)[0].boundary, S(8.95));
  s.run(9.5);
  const [b1] = voicesOf(s.seen, "b1");
  assert.equal(b1.start, S(8.95));
  assert.equal(b1.offset, 0);
  assert.equal(s.e.stats()["same time past exit"], 1);
});

test("a sounding piece's switch track changes sub-track by its own rule", () => {
  const fadeOf = (time, offset, curve = "Linear") => ({ transitionTime: time, iFadeOffset: offset, eFadeCurve: { label: curve } });
  const switching = (sync, src = fadeOf(0, 0), dst = fadeOf(1000, -1000, "SineRecip")) => (w) => {
    w.nodes.tb1 = {
      SwitchParams: { uGroupID: "S", uDefaultSwitch: "s0", arSwitchAssoc: ["s0", "s1"] },
      ...(sync && { TransParams: { srcFadeParams: src, eSyncType: { label: sync }, uCueFilterHash: 0, destFadeParams: dst } }),
    };
  };
  const b1 = (s) => s.e.voices().find((v) => v.segment === "b1");
  // b1 plays from 0.05; its second sub-track fades in over the second before the swap.
  const s = setup(switching("Immediate"), { sync: { G: "B" } });
  s.run(2);
  assert.equal(b1(s).swaps, undefined);
  game(s, "S", "s1");
  let [swap] = b1(s).swaps;
  assert.deepEqual([swap.track, swap.take, swap.at, swap.heard], ["tb1", 1, S(3.05), S(2.05)]);
  assert.deepEqual([swap.in[0], swap.in.at(-1)], [[S(2.05), 0, true], [S(3.05), 1, false]]);
  assert.deepEqual(swap.out, [[S(3.05), 1, true], [S(3.05), 0, true]], "no fade-out: the old one is cut there");
  assert.deepEqual(b1(s).takes, { tb1: 0 }, "what it entered with");
  assert.ok(s.log.some((n) => n.kind === "trackSwitched" && n.take === 1 && n.switchAt === S(3.05)));
  // Not heard yet, a change of mind takes it back; once heard, the next swap follows it.
  game(s, "S", "s0", 2.02);
  assert.equal(b1(s).swaps, undefined);
  game(s, "S", "s1", 2.02);
  game(s, "H", "Y", 2.03);
  assert.equal(b1(s).swaps.length, 1, "another group's change leaves it where it is");
  assert.equal(b1(s).swaps[0].at, S(3.07));
  game(s, "S", "s0", 2.5);
  assert.deepEqual(b1(s).swaps.map((x) => [x.take, x.at]), [[1, S(3.07)], [0, S(4.12)]], "after the first has faded in");
  assert.ok(b1(s).swaps[1].heard >= Math.max(b1(s).swaps[0].in.at(-1)[0], b1(s).swaps[0].out.at(-1)[0]), "its fades after the first one's");
  game(s, "S", "s1", 2.6);
  assert.deepEqual(b1(s).swaps.map((x) => x.take), [1], "back to what the first swap brings");
  // The next piece is entered with the value then in force.
  s.run(8.5);
  assert.deepEqual(voicesOf(s.seen, "b1").at(-1).takes, { tb1: 1 });

  // On the beat, with a fade-out before it; without a rule, at once.
  const beat = setup(switching("NextBeat", fadeOf(200, 0), fadeOf(0, 0)), { sync: { G: "B" } });
  beat.run(2);
  game(beat, "S", "s1");
  [swap] = b1(beat).swaps;
  assert.equal(swap.at, S(2.55), "the first beat a margin and the fade from now");
  assert.deepEqual([swap.out[0], swap.out.at(-1)], [[S(2.35), 1, true], [S(2.55), 0, false]]);
  assert.deepEqual(swap.in, [[S(2.55), 0, true], [S(2.55), 1, true]]);
  const plain = setup(switching(null), { sync: { G: "B" } });
  plain.run(2);
  game(plain, "S", "s1");
  assert.equal(b1(plain).swaps[0].at, S(2.05));
  // Too late in the piece for its rule: it stays as it is.
  const exit = setup(switching("EntryMarker"), { sync: { G: "B" } });
  exit.run(2);
  game(exit, "S", "s1");
  assert.equal(b1(exit).swaps, undefined);
  // Kept through a snapshot.
  const copy = new MusicEngine({ ...s.w, seed: 1 }).restore(plain.e.snapshot());
  assert.deepEqual(copy.voices().find((v) => v.segment === "b1").swaps, b1(plain).swaps);
});

test("a change is committed its tracks' authored look-ahead before it sounds, a second where none is authored", () => {
  const commit = (lookAhead) => {
    const s = setup((w) => {
      if (lookAhead != null) w.nodes.tb1 = { iLookAheadTime: lookAhead };
    });
    s.run(3.2);
    game(s, "G", "B");
    return { s, p: planned(s.log)[0] };
  };
  // b1 enters on the bar at 5.05.
  assert.equal(commit().p.commitAt, S(4.05));
  assert.equal(commit(400).p.commitAt, S(4.65));
  assert.equal(commit(100).p.commitAt, S(4.95));
  assert.equal(commit(0).p.commitAt, S(5), "never less than the margin");
  assert.equal(commit(-250).p.commitAt, S(4.05), "not a look-ahead time");
  assert.equal(commit(5000).p.commitAt, S(4.05), "never more than a second");
  // A change of mind half a second before the bar: given up while not yet
  // committed, too late once it is.
  const early = commit(400).s;
  game(early, "G", "A", 4.5);
  assert.ok(early.log.some((n) => n.kind === "transitionCancelled" && n.reason === "returned"));
  early.run(6);
  assert.deepEqual(entered(early.log), ["a1"]);
  const late = commit().s;
  game(late, "G", "A", 4.5);
  assert.ok(!late.log.some((n) => n.kind === "transitionCancelled"));
  late.run(6);
  assert.deepEqual(entered(late.log).slice(0, 2), ["a1", "b1"]);
  // The piece itself is committed that long before its start.
  const s = commit(400).s;
  s.run(4.6);
  assert.equal(s.e.voices().find((v) => v.segment === "b1").committed, false);
  s.run(4.7);
  assert.equal(s.e.voices().find((v) => v.segment === "b1").committed, true);
});

test("a playlist left and entered again goes on from where it was", () => {
  // B's playlist steps through b1, c1, d1: one piece per visit.
  const stepping = (w) => {
    const piece = (SegmentID) => ({ SegmentID, eRSType: { label: "None" }, Loop: 1 });
    w.nodes.PB.pPlayList = [{ AkMusicRanSeqPlaylistItem: { SegmentID: 0, eRSType: { label: "StepSequence" }, Loop: 1, pPlayList: { AkMusicRanSeqPlaylistItem: ["b1", "c1", "d1"].map(piece) } } }];
    w.nodes.PB.children = ["b1", "c1", "d1"];
    for (const id of w.nodes.PB.children) w.nodes[id].parent = ["PB"];
    w.nodes.MUSIC.pRules.AkMusicTransitionRule = [rule("PB", "Immediate"), rule("PA", "Immediate")];
  };
  const s = setup(stepping);
  assert.equal(s.e.playlistState("PB"), undefined);
  // Two seconds apart: a1's second of pre-entry plays before each return to A.
  for (const [at, value] of [[1, "B"], [3, "A"], [5, "B"], [7, "A"], [9, "B"], [11, "A"], [13, "B"]]) {
    s.run(at);
    game(s, "G", value);
  }
  s.run(14);
  assert.deepEqual(entered(s.log).filter((id) => id !== "a1"), ["b1", "c1", "d1", "b1"]);
  assert.deepEqual(s.e.playlistState("PB"), { "": { index: 1 } });
  assert.deepEqual(s.e.playlistState(), { PB: { "": { index: 1 } } });
  // A plan given up does not count: only what a lane took.
  const t = setup(stepping);
  t.run(1);
  game(t, "G", "B");
  t.run(3);
  game(t, "G", "A");
  t.run(5);
  const before = t.e.playlistState("PB");
  assert.deepEqual(before, { "": { index: 1 } });
  t.e.preview([{ type: "setState", group: "G", value: "B" }], { until: S(7) });
  assert.deepEqual(t.e.playlistState("PB"), before, "a look ahead is not a visit");
  // Waiting for a1's exit cue, then given up.
  t.w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = rule("PB", "ExitMarker");
  game(t, "G", "B", 5.2);
  assert.equal(t.e.lanes()[0].pending.target, "PB");
  assert.deepEqual(t.e.playlistState("PB"), before, "planned, not yet taken");
  game(t, "G", "A", 5.4);
  assert.deepEqual(t.e.playlistState("PB"), before);
  // Saved and restored with the rest of the state.
  const copy = new MusicEngine({ ...t.w, seed: 1 }).restore(t.e.snapshot());
  assert.deepEqual(copy.playlistState("PB"), before);
});

test("a container that does not continue on a switch change starts its music again", () => {
  // G = A2 picks the playlist G = A does.
  const twin = (flag) => (w) => {
    w.nodes.MUSIC.AkDecisionTree.pNodes.Node.pNodes.Node.push({ key: "A2", audioNodeId: "PA" });
    if (flag != null) w.nodes.MUSIC.bIsContinuePlayback = flag;
    w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(rule("PA", "NextBar"));
  };
  for (const flag of [undefined, 1]) {
    const s = setup(twin(flag));
    s.run(3.2);
    game(s, "G", "A2");
    s.run(10);
    assert.equal(planned(s.log).length, 0, "it continues: flag " + flag);
    assert.deepEqual(entered(s.log), ["a1", "a2"]);
  }
  const s = setup(twin(0));
  s.run(3.2);
  game(s, "H", "Y");
  assert.equal(planned(s.log).length, 0, "another group's change is none of its business");
  game(s, "G", "A2");
  const [p] = planned(s.log);
  assert.equal(p.target, "PA");
  assert.equal(p.boundary, S(5.05));
  s.run(6);
  assert.deepEqual(entered(s.log), ["a1", "a1"], "the playlist from its top");
  game(s, "G", "A2");
  assert.equal(planned(s.log).length, 1, "the same value again changes nothing");
});

// N switches MUSIC to nothing; the rules to and from nothing fade.
const nothing = (w) => {
  w.nodes.MUSIC.AkDecisionTree.pNodes.Node.pNodes.Node.push({ key: "N", audioNodeId: 0 });
  const out = rule(0, "NextBar", { fadeOut: 2000 });
  out.AkMusicTransSrcRule.iFadeOffset = 2000;
  const back = rule(-1, "NextBar", { fadeIn: 1000 });
  back.srcID = 0;
  w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(out, back);
};

test("switching to nothing uses the rule to nothing; leaving it starts at once with the rule from nothing", () => {
  const s = setup(nothing);
  s.run(3.2);
  game(s, "G", "N");
  const [p] = planned(s.log);
  assert.equal(p.target, null);
  assert.equal(p.sync, "NextBar");
  assert.equal(p.boundary, S(5.05), "on the bar, not at the exit cue");
  s.run(6);
  const [a1] = voicesOf(s.seen, "a1");
  assert.equal(a1.stopAt, S(7.05), "faded out over two seconds from the bar");
  assert.equal(a1.points.at(-1)[1], 0);
  game(s, "G", "A");
  assert.equal(planned(s.log).length, 1, "no transition from nothing: a start");
  s.run(8);
  const back = voicesOf(s.seen, "a1").at(-1);
  assert.notEqual(back.id, a1.id);
  assert.equal(back.start, S(6.05), "at once");
  assert.equal(back.role, "start");
  assert.deepEqual(back.points.slice(0, 2), [[S(6.05), 0, true], [S(7.05), 0, true]], "silent pre-entry, then");
  assert.deepEqual(back.points.at(-1), [S(8.05), 1, false], "the rule from nothing fades it in from its entry cue");
  assert.equal(voicesOf(s.seen, "a1")[0].stopAt, S(7.05), "the old piece finishes its fade");
  assert.deepEqual(entered(s.log), ["a1", "a1"]);
});

test("a lane starting from nothing plays the rule's transition segment first", () => {
  const s = setup(
    (w) => {
      w.nodes.tr = { type: "CAkMusicSegment", AkMeterInfo: meter, parent: ["MUSIC"] };
      w.segments.set("tr", { ...w.segments.get("b1"), id: "tr", durationMs: 2000, markers: { AkMusicMarkerWwise: [{ id: EXIT, fPosition: 2000 }] } });
      const r = rule("PB", "ExitMarker");
      r.srcID = 0;
      r.AllocTransObjectFlag = 1;
      r.AkMusicTransitionObject = {
        segmentID: "tr",
        fadeInParams: { transitionTime: 0, iFadeOffset: 0 },
        fadeOutParams: { transitionTime: 0, iFadeOffset: 0 },
        bPlayPreEntry: 1,
        bPlayPostExit: 1,
      };
      w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(r);
    },
    { sync: { G: "B" } },
  );
  s.run(3);
  const [tr] = voicesOf(s.seen, "tr"),
    [b1] = voicesOf(s.seen, "b1");
  assert.equal(tr.kind, "bridge");
  assert.equal(tr.start, S(0.05));
  assert.equal(b1.entryAt, S(2.05), "the destination on the bridge's exit");
  assert.deepEqual(entered(s.log), ["b1"]);
  assert.equal(s.e.stats()["transition segment"], 1);
});

test("a stop with a fade lets what sounds fade out as a tail; Stop All stops every lane", () => {
  const s = setup((w) => {
    w.nodes.FADE = { type: "CAkEvent", actions: ["sf"] };
    w.nodes.sf = action("CAkActionStop", { idExt: "MUSIC", eFadeCurve: { label: "Linear" } });
    w.nodes.sf.pProps = { AkPropBundle: [{ pID: { label: "TransitionTime" }, pValue: 2000 }] };
    w.nodes.ALL = { type: "CAkEvent", actions: ["sa"] };
    w.nodes.sa = action("CAkActionStop", { idExt: 0 });
  });
  s.run(3);
  s.cmd({ type: "postEvent", event: "FADE" });
  const stopped = s.log.find((n) => n.kind === "laneStopped" && n.root === "MUSIC");
  assert.equal(stopped.until, S(5));
  assert.deepEqual(s.e.lanes().map((l) => l.root), ["CTRL"]);
  const tail = s.e.voices().find((v) => v.segment === "a1");
  assert.equal(tail.stopAt, S(5));
  assert.deepEqual(tail.points.slice(-1), [[S(5), 0, false]]);
  assert.ok(!s.e.voices().some((v) => v.segment === "a2"), "the queued piece goes at once");
  s.run(4);
  assert.equal(s.e.voices().find((v) => v.segment === "a1").points.length, tail.points.length);
  s.run(5.1);
  assert.ok(!s.e.voices().some((v) => v.root === "MUSIC"), "gone after its fade");
  s.cmd({ type: "postEvent", event: "START" });
  s.cmd({ type: "postEvent", event: "ALL" });
  assert.deepEqual(s.e.lanes(), []);
  s.cmd({ type: "postEvent", event: "START" });
  s.run(6);
  s.cmd({ type: "stopAll", transitionMs: 500 });
  assert.equal(s.e.voices().filter((v) => v.root === "MUSIC").at(-1).stopAt, S(6.5), "a command's fade");
});

// I follows game parameter P instead of being set: Low below 50, High from it.
const driven = (ramp) => (w) => {
  w.nodes.START.actions = w.nodes.START.actions.filter((a) => a !== "s2");
  w.settings.switchGroups = { I: { parameter: "P", points: [[0, "Low"], [50, "High"]] } };
  w.settings.parameters = { P: 0 };
  if (ramp) w.settings.ramps = { P: ramp };
};
const planAt = (s) => planned(s.log, "CTRL")[0]?.at;

test("a game parameter moved over a transition time changes its switches as it crosses them", () => {
  const s = setup(driven());
  s.run(1.2);
  s.cmd({ type: "setParameter", parameter: "P", value: 100, transitionMs: 1000 });
  assert.equal(s.e.gameSync().parameters.P, 100, "the value set");
  assert.deepEqual(s.e.gameSync().glides.P, { from: 0, to: 100, start: S(1.2), end: S(2.2), curve: "Linear" });
  const change = s.log.findLast((n) => n.kind === "gameSyncChanged").changes[0];
  assert.deepEqual(change.glide, s.e.gameSync().glides.P);
  assert.equal(planAt(s), undefined, "not yet at 50");
  s.run(2.3);
  assert.equal(planAt(s), S(1.7), "planned as it reaches 50");
  assert.equal(s.e.gameSync().glides, undefined, "arrived");
  // An action's TransitionTime does the same.
  const a = setup((w) => {
    driven()(w);
    w.nodes.UP = { type: "CAkEvent", actions: ["up"] };
    w.nodes.up = action("CAkActionSetGameParameter", { idExt: "P", eValueMeaning: { label: "Independent" }, base: 100, eFadeCurve: { label: "Linear" } });
    w.nodes.up.pProps = { AkPropBundle: [{ pID: { label: "TransitionTime" }, pValue: 1000 }] };
  });
  a.run(1.2);
  a.cmd({ type: "postEvent", event: "UP" });
  a.run(2.3);
  assert.equal(planAt(a), S(1.7));
});

test("bypassing an active reset reaches the default immediately", () => {
  const s = setup(driven());
  s.cmd({ type: "setParameter", parameter: "P", value: 100, bypass: true });
  s.cmd({ type: "resetParameter", parameter: "P", transitionMs: 1000 });
  assert.ok(s.e.gameSync().glides.P);
  s.cmd({ type: "resetParameter", parameter: "P", bypass: true });
  assert.equal(s.e.gameSync().glides, undefined);
});

test("a game parameter moves by its authored slew rate or filtering unless bypassed", () => {
  const slew = setup(driven({ type: "SlewRate", up: 100, down: 100 }));
  slew.run(1.2);
  slew.cmd({ type: "setParameter", parameter: "P", value: 100 });
  slew.run(2.3);
  assert.equal(planAt(slew), S(1.7), "100 units a second reach 50 in half a second");
  const filter = setup(driven({ type: "FilteringOverTime", up: 2, down: 2 }));
  filter.run(1.2);
  filter.cmd({ type: "setParameter", parameter: "P", value: 100 });
  assert.equal(filter.e.gameSync().glides.P.filter, true);
  filter.run(4);
  // 99.5% of the way in two seconds: half way after 2 * ln 2 / ln 200 s.
  const half = S(1.2) + (2 * RATE * Math.log(2)) / Math.log(200);
  assert.ok(Math.abs(planAt(filter) - half) <= 1, "crosses 50 on its exponential approach");
  const bypass = setup(driven({ type: "FilteringOverTime", up: 2, down: 2 }));
  bypass.run(1.2);
  bypass.cmd({ type: "setParameter", parameter: "P", value: 100, bypass: true });
  assert.equal(planAt(bypass), S(1.2), "at once");
  assert.equal(bypass.e.gameSync().glides, undefined);
});

test("returning to the current target calls a pending change off", () => {
  const s = setup();
  s.run(3.2);
  game(s, "G", "B");
  game(s, "G", "A", 3.5);
  assert.ok(s.log.some((n) => n.kind === "transitionCancelled" && n.reason === "returned"));
  assert.equal(s.e.lanes()[0].pending, null);
  s.run(12);
  assert.deepEqual(entered(s.log), ["a1", "a2"]);
  game(s, "G", "A");
  assert.equal(planned(s.log).length, 1, "an unchanged target plans nothing");
});

test("a situation with nothing to play is silent and says so", () => {
  const s = setup(null, { sync: { G: "Z" } });
  s.run(1);
  assert.ok(s.log.some((n) => n.kind === "nothingToPlay" && n.root === "MUSIC"));
  assert.ok(s.log.some((n) => n.kind === "laneIdle" && n.root === "MUSIC"));
  assert.ok(!s.e.voices().some((v) => v.root === "MUSIC"));
});

test("a change pending to something with nothing to play is left alone by unrelated game sync", () => {
  const s = setup((w) => w.segments.delete("c1"));
  s.run(2);
  game(s, "G", "C");
  const [plan] = planned(s.log);
  assert.equal(plan.target, null);
  const before = s.log.length;
  for (let i = 0; i < 3; i++) game(s, "Z", "v" + i, 2.5 + i);
  const since = s.log.slice(before).filter((n) => n.root === "MUSIC" && /transition|nothing/.test(n.kind));
  assert.deepEqual(since, [], "not called off, planned again or said again");
  assert.equal(s.e.lanes()[0].pending.boundary, plan.boundary);
  game(s, "G", "A");
  assert.equal(s.log.at(-1).kind, "transitionCancelled");
  assert.equal(s.log.at(-1).reason, "returned", "going back still calls it off");
});

test("an exhausted playlist leaves its lane idle", () => {
  const s = setup((w) => (w.nodes.PA.pPlayList[0].AkMusicRanSeqPlaylistItem.Loop = 1));
  s.run(40);
  assert.deepEqual(entered(s.log), ["a1", "a2"]);
  assert.ok(s.log.some((n) => n.kind === "laneIdle" && n.root === "MUSIC"));
  assert.ok(!s.e.voices().some((v) => v.root === "MUSIC"));
});

// ── Determinism ──────────────────────────────────────────────────────────

// A busy scenario: logic cue moving the music, delayed effects, stingers,
// a random playlist, a transition replaced while pending, a filtered game
// parameter driving a switch track, a stop fading out.
const busyWorld = (w) => {
  accent({ SyncPlayAt: { label: "NextBeat" }, DontRepeatTime: 500 })(w);
  w.nodes.PB.pStingers = w.nodes.PA.pStingers;
  w.nodes.tb1 = { SwitchParams: { uGroupID: "S", uDefaultSwitch: "s0", arSwitchAssoc: ["s0", "s1"] } };
  w.settings.switchGroups = { S: { parameter: "fps", points: [[0, "s0"], [15, "s1"]] } };
  w.settings.ramps = { fps: { type: "FilteringOverTime", up: 2, down: 1 } };
};
const busyCommands = [
  [1.2, { type: "setSwitch", group: "I", value: "High" }],
  [2.0, { type: "postTrigger", trigger: "accent" }],
  [5.6, { type: "postTrigger", trigger: "accent" }],
  [9.0, { type: "setParameter", parameter: "fps", value: 30 }],
  [12.0, { type: "setState", group: "G", value: "R" }],
  [12.02, { type: "setState", group: "G", value: "D" }],
  [20.0, { type: "setState", group: "G", value: "C" }],
  [21.0, { type: "resetParameter", parameter: "fps" }],
  [35.0, { type: "stopLane", root: "MUSIC", transitionMs: 3000 }],
];
function busy({ seed = 3, stops = [], from, upTo = 40 } = {}) {
  const w = world();
  busyWorld(w);
  let e = new MusicEngine({ ...w, seed });
  const log = [];
  if (from) e = new MusicEngine({ ...w, seed: 99 }).restore(JSON.parse(JSON.stringify(from.snapshot)));
  else {
    e.command({ type: "postEvent", event: "START" });
    log.push(...e.take());
  }
  const snapshots = [];
  const marks = [...stops].sort((a, b) => a - b);
  const go = (to) => {
    while (marks.length && marks[0] <= to) {
      const t = marks.shift();
      if (t < e.time) continue;
      log.push(...e.advance(t));
      snapshots.push({ at: t, snapshot: e.snapshot(), logLength: log.length });
    }
    log.push(...e.advance(to));
  };
  for (const [at, c] of busyCommands) {
    if (S(at) < e.time) continue;
    go(S(at));
    e.command({ ...c, at: S(at) });
    log.push(...e.take());
  }
  go(S(upTo));
  return { e, log, snapshots, voices: e.voices(), snapshot: e.snapshot() };
}

test("one big advance and many small ones give the same run", () => {
  const big = busy();
  const fine = busy({ stops: Array.from({ length: 800 }, (_, i) => S(i * 0.05)) });
  const odd = busy({ stops: Array.from({ length: 300 }, (_, i) => Math.floor((i * i * 7919) % S(40))) });
  assert.ok(big.log.length > 30);
  for (const other of [fine, odd]) {
    assert.deepEqual(other.log, big.log);
    assert.deepEqual(other.voices, big.voices);
    assert.equal(JSON.stringify(other.snapshot), JSON.stringify(big.snapshot));
  }
  assert.ok(big.log.some((n) => n.kind === "stingerScheduled"));
  assert.ok(big.log.some((n) => n.kind === "cueFired"));
  assert.ok(big.log.some((n) => n.kind === "transitionCancelled" && n.reason === "replaced"));
  assert.ok(big.log.some((n) => n.kind === "gameSyncChanged" && n.changes.some((c) => c.glide?.filter)));
  assert.ok(big.log.some((n) => n.kind === "laneStopped" && n.until > n.at), "a tail fades out");
});

test("snapshot and restore continue exactly as the uninterrupted run", () => {
  const whole = busy();
  const times = [S(0.05), S(3.05), S(5), S(5.05), S(9.05), S(9.5), S(12.5), S(13), S(20.5), S(21.2), S(33.333), S(36)];
  const stopped = busy({ stops: times });
  for (const { at, snapshot, logLength } of stopped.snapshots) {
    const resumed = busy({ from: { snapshot } });
    assert.equal(resumed.e.time, S(40));
    assert.deepEqual([...whole.log.slice(0, logLength), ...resumed.log], whole.log, "at " + sec(at));
    assert.deepEqual(resumed.voices, whole.voices, "voices at " + sec(at));
    assert.equal(JSON.stringify(resumed.snapshot), JSON.stringify(whole.snapshot));
  }
});

test("snapshots are plain JSON and voice ids are stable", () => {
  const s = setup();
  s.run(3.2);
  game(s, "G", "B");
  const snap = s.e.snapshot();
  assert.deepEqual(JSON.parse(JSON.stringify(snap)), snap);
  const ids = s.e.voices().map((v) => v.id);
  const copy = new MusicEngine({ ...world(), seed: 0 }).restore(JSON.parse(JSON.stringify(snap)));
  assert.deepEqual(copy.voices().map((v) => v.id), ids);
  assert.deepEqual(copy.voices(), s.e.voices());
  assert.deepEqual(copy.advance(S(8)), s.e.advance(S(8)));
});

test("a fork is independent of the original", () => {
  const s = setup();
  s.run(3.2);
  const before = JSON.stringify(s.e.snapshot());
  const fork = s.e.fork();
  fork.command({ type: "setState", group: "G", value: "B" });
  const ahead = fork.advance(S(10));
  assert.ok(ahead.some((n) => n.kind === "pieceEntered" && n.segment === "b1"));
  assert.equal(JSON.stringify(s.e.snapshot()), before, "the original is untouched");
  const plain = setup();
  plain.run(3.2);
  s.run(12);
  plain.run(12);
  assert.deepEqual(s.log, plain.log);
});

test("a fork predicts what a state change would start, and when", () => {
  const s = setup();
  s.run(3.2);
  const fork = s.e.fork();
  fork.command({ type: "setState", group: "G", value: "B" });
  const [plan] = fork.take().filter((n) => n.kind === "transitionPlanned");
  game(s, "G", "B");
  const [real] = planned(s.log);
  assert.deepEqual(plan, real);
});

test("the same seed and commands give the same run; another seed can differ", () => {
  assert.deepEqual(busy({ seed: 5 }).log, busy({ seed: 5 }).log);
  const runs = [5, 6, 7, 8].map((seed) => JSON.stringify(busy({ seed }).log));
  assert.ok(new Set(runs).size > 1);
});

test("commands must not be in the past and time must be integer samples", () => {
  const e = new MusicEngine({ ...world(), seed: 1 });
  e.advance(S(1));
  assert.throws(() => e.command({ type: "postEvent", event: "START", at: S(0.5) }), RangeError);
  assert.throws(() => e.advance(1.5), TypeError);
  assert.throws(() => e.command({ type: "nope" }), /Unknown/);
});

// ── Preview ──────────────────────────────────────────────────────────────

test("preview reports what would happen and leaves the engine as it was", () => {
  const s = setup();
  s.run(3.2);
  const before = JSON.stringify(s.e.snapshot());
  const p = s.e.preview([{ type: "setState", group: "G", value: "B" }], { until: S(6) });
  assert.equal(JSON.stringify(s.e.snapshot()), before);
  const plan = p.notes.find((n) => n.kind === "transitionPlanned" && n.root === "MUSIC");
  assert.equal(plan.boundary, S(5.05));
  assert.equal(plan.sync, "NextBar");
  assert.deepEqual(entered(p.notes), ["b1"]);
  assert.equal(p.sync.groups.G, "B");
  assert.equal(p.time, S(6));
  const a1 = p.voices.find((v) => v.segment === "a1");
  assert.equal(a1.stopAt, S(5.05), "the last state of the outgoing piece");
  assert.ok(p.voices.find((v) => v.segment === "b1").committed);
  // The real run does what the preview said.
  game(s, "G", "B");
  s.run(6);
  assert.deepEqual(entered(s.log), ["a1", "b1"]);
  assert.equal(voicesOf(s.seen, "b1")[0].start, p.voices.find((v) => v.segment === "b1").start);
});

test("preview applies timed commands in order and can stop at a notification", () => {
  const s = setup();
  s.run(1);
  const p = s.e.preview([{ type: "setState", group: "G", value: "C", at: S(7) }], {
    stop: (n) => n.kind === "pieceEntered" && n.root === "MUSIC",
  });
  assert.deepEqual(entered(p.notes), ["c1"]);
  assert.equal(p.time, S(9.05) + 1, "stopped after the batch that entered c1");
  const gone = s.e.preview([], { until: S(12) }).voices.find((v) => v.segment === "a1");
  assert.ok(gone.gone > S(9.05), "a voice that left says when");
  assert.equal(s.e.time, S(1));
});

// ── Timeline ─────────────────────────────────────────────────────────────

const timelineCommands = [
  { at: 0, type: "postEvent", event: "START" },
  { at: S(1.2), type: "setSwitch", group: "I", value: "High" },
  { at: S(9), type: "setParameter", parameter: "fps", value: 30 },
  { at: S(12), type: "setState", group: "G", value: "R" },
  { at: S(12), type: "postTrigger", trigger: "accent" },
];
const timeline = (o = {}) => {
  const w = world();
  busyWorld(w);
  return new MusicTimeline({ ...w, seed: 3, commands: timelineCommands, interval: S(4), ...o });
};

test("a timeline gives the same state at any time however it got there", () => {
  const straight = timeline();
  const notes = straight.advance(S(30));
  assert.ok(notes.some((n) => n.kind === "pieceEntered" && n.segment === "b1"));
  const jumpy = timeline();
  for (const t of [20, 5, 25, 0.5, 13, 30]) jumpy.seek(S(t));
  assert.equal(JSON.stringify(jumpy.engine.snapshot()), JSON.stringify(straight.engine.snapshot()));
  const stepped = timeline();
  while (stepped.next() != null && stepped.next() < S(30)) stepped.step();
  stepped.advance(S(30));
  assert.equal(JSON.stringify(stepped.engine.snapshot()), JSON.stringify(straight.engine.snapshot()));
  assert.ok(jumpy.snaps.length > 3, "snapshots are kept as it runs");
});

test("a timeline branches by truncation and appends at the current time", () => {
  const t = timeline();
  t.advance(S(20));
  assert.throws(() => {
    t.seek(S(5));
    t.command({ type: "setState", group: "G", value: "C" });
  }, /end of the log/);
  t.truncate(S(5));
  assert.equal(t.time, S(5));
  assert.equal(t.length, 2);
  t.command({ type: "setState", group: "G", value: "C" });
  assert.deepEqual(t.commands.at(-1), { type: "setState", group: "G", value: "C", at: S(5) });
  t.advance(S(20));
  const w = world();
  busyWorld(w);
  const again = new MusicTimeline({ ...w, seed: 3, ...t.toJSON() });
  again.seek(S(20));
  assert.equal(JSON.stringify(again.engine.snapshot()), JSON.stringify(t.engine.snapshot()));
  const plain = new MusicEngine({ ...w, seed: 3 });
  for (const c of t.commands) plain.command(c);
  plain.advance(S(20));
  assert.equal(JSON.stringify(plain.snapshot()), JSON.stringify(t.engine.snapshot()));
});

test("a timeline's state at another time and its preview leave it in place", () => {
  const t = timeline();
  t.advance(S(10));
  const before = JSON.stringify(t.engine.snapshot());
  const early = t.stateAt(S(2));
  assert.equal(early.time, S(2));
  assert.equal(early.gameSync().groups.I, "High");
  t.seek(S(8));
  const p = t.preview([], { until: S(14) });
  assert.equal(p.sync.groups.G, "R", "logged commands ahead are part of the preview");
  t.seek(S(10));
  assert.equal(JSON.stringify(t.engine.snapshot()), before);
});

test("looking ahead on a timeline does not outlive a command appended behind it", () => {
  const t = timeline();
  t.advance(S(13));
  assert.equal(t.stateAt(S(40)).time, S(40));
  t.command({ type: "setState", group: "G", value: "C" });
  t.advance(S(45));
  t.seek(S(30));
  const w = world();
  busyWorld(w);
  const again = new MusicTimeline({ ...w, seed: 3, ...t.toJSON() });
  again.seek(S(30));
  assert.equal(JSON.stringify(t.engine.snapshot()), JSON.stringify(again.engine.snapshot()));
});

test("the newest playlist pick replaces the opening of a transition already planned", () => {
  const { e, cmd, run, log } = setup();
  run(1);
  const lane = () => e.state.lanes.find((l) => l.root === "MUSIC");
  const files = e.catalog.fileChoices("a1", "PR");
  const pick = (segment) => ({ type: "setGameSync", groups: { G: "R" }, playlistPick: { ...files.find((f) => f.segment === segment), root: "MUSIC" } });
  const cancelled = () => log.filter((n) => n.kind === "transitionCancelled").map((n) => n.reason);
  cmd(pick("r2"));
  assert.equal(lane().pending?.dest, "r2");
  // The inputs are the same, so only the pick says anything new.
  cmd(pick("r3"));
  assert.equal(lane().pending?.dest, "r3");
  assert.equal(lane().playlistPick, undefined, "no pick left over");
  assert.deepEqual(cancelled(), ["replaced"]);
  assert.equal(planned(log).length, 2);
  // The same pick again leaves the plan alone.
  const plan = lane().pending;
  cmd(pick("r3"));
  assert.equal(lane().pending, plan);
  assert.equal(lane().playlistPick, undefined, "no pick left over");
  assert.deepEqual(cancelled(), ["replaced"]);
  run(20);
  assert.equal(entered(log)[1], "r3");
});

test("a playlist pick replaces an opening the playlist drew by itself", () => {
  const { e, cmd, run, log } = setup();
  run(1);
  const lane = () => e.state.lanes.find((l) => l.root === "MUSIC");
  cmd({ type: "setGameSync", groups: { G: "R" } });
  const drawn = lane().pending?.dest;
  const other = e.catalog.fileChoices("a1", "PR").find((f) => f.segment !== drawn);
  cmd({ type: "setGameSync", groups: { G: "R" }, playlistPick: { ...other, root: "MUSIC" } });
  assert.equal(lane().pending?.dest, other.segment);
  run(20);
  assert.equal(entered(log)[1], other.segment);
});

test("a playlist pick sent while a plan to another playlist is pending waits for its own plan", () => {
  const { e, cmd, run } = setup();
  run(1);
  const lane = () => e.state.lanes.find((l) => l.root === "MUSIC");
  const file = e.catalog.fileChoices("a1", "PR")[0];
  cmd({ type: "setGameSync", groups: { G: "B" } });
  const plan = lane().pending;
  assert.equal(plan?.target, "PB");
  // Unchanged inputs: nothing to plan, and the plan to PB is not touched.
  cmd({ type: "setGameSync", groups: { G: "B" }, playlistPick: { ...file, root: "MUSIC" } });
  assert.equal(lane().pending, plan);
});
