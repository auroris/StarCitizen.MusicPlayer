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
} from "../public/music-engine.js";
import { nextGrid } from "../public/music-engine-catalog.js";
import { EXIT, action, meter, rule, setState, world } from "./helpers/music-fixtures.js";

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
  if (sync) cmd({ type: "setGameSync", groups: sync });
  cmd({ type: "postEvent", event: "START", keep: Object.keys(sync ?? {}) });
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
    CAkStinger: { TriggerID: "accent", SegmentID: "d1", numSegmentLookAhead: "0", ...o },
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
    r.AkMusicTransSrcRule.iFadeOffset = "500";
    r.AkMusicTransDstRule.iFadeOffset = "-500";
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
    ["NextMarker", {}, 4.05],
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
    r.AkMusicTransSrcRule.iFadeOffset = "2000";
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
  const cut = setup((w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[1].AkMusicTransSrcRule.bPlayPostExit = "0"));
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
      ...names.map(([name, at], i) => ({ id: "d" + i, pMarkerName: name, fPosition: String(at) })),
    );
  };
  const match = setup((w) => {
    marks(w, [["ToLower", 1000], ["ToHigher", 2000]]);
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[2].AkMusicTransDstRule.bDestMatchSourceCueName = "1";
  });
  match.run(3.2);
  game(match, "G", "D");
  match.run(4.5);
  const [d1] = voicesOf(match.seen, "d1");
  assert.equal(d1.start, S(4.05));
  assert.equal(d1.offset, S(2), "enters at the cue named like the source's");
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
      markers: { AkMusicMarkerWwise: [{ id: EXIT, fPosition: "2000" }] },
    });
    const r = rule("PB", "NextBar");
    r.AllocTransObjectFlag = "1";
    r.AkMusicTransitionObject = {
      segmentID: "tr",
      fadeInParams: { transitionTime: "500", iFadeOffset: "0" },
      fadeOutParams: { transitionTime: "0", iFadeOffset: "0" },
      bPlayPreEntry: "1",
      bPlayPostExit: "1",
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
      markers: { AkMusicMarkerWwise: [{ id: EXIT, fPosition: "2000" }] },
    });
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
  const s = setup(accent({ SyncPlayAt: { label: "NextGrid" }, DontRepeatTime: "3000" }));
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
      w.segments.get("a2").markers.AkMusicMarkerWwise.push({ id: "1001", pMarkerName: "Accent", fPosition: "2000" });
      accent({ SyncPlayAt: { label: "NextUserMarker" }, uCueFilterHash: cueHash("Accent"), numSegmentLookAhead: String(lookAhead) })(w);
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
    w.segments.get("a2").markers.AkMusicMarkerWwise.push({ id: "1001", pMarkerName: "Accent", fPosition: "2000" });
    accent({ SyncPlayAt: { label: "NextUserMarker" }, uCueFilterHash: cueHash("Accent"), numSegmentLookAhead: "1" })(w);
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
  w.segments.get("a2").markers.AkMusicMarkerWwise[0].fPosition = "4000";
  w.segments.get("a2").tracks[0].clips.push({ trackID: "0", sourceID: "0", eventID: "SET_H", fPlayAt: "0", fBeginTrimOffset: "0" });
  w.nodes.SET_H = { type: "CAkEvent", actions: ["sh"] };
  w.nodes.sh = setState("H", "Y");
};

test("a held-back next piece that a change replaces never starts and fires no cues", () => {
  const s = setup(lateNext);
  s.run(3);
  game(s, "G", "C");
  s.run(5.5);
  const a2 = s.e.voices().find((v) => v.segment === "a2");
  assert.equal(a2.held, true);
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
    r.AkMusicTransSrcRule.iFadeOffset = "-1000";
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

test("an immediate change before the first piece sounds drops it", () => {
  const s = setup((w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[1] = rule("PC", "Immediate")), {
    before: (e, cmd) => cmd({ type: "defer", root: "MUSIC", until: S(1) }),
  });
  s.run(0.5);
  const lane = s.e.lanes()[0],
    first = s.e.voices().find((v) => v.id === lane.cur);
  assert.equal(first.segment, "a1");
  assert.equal(first.start, S(1), "the deferred first piece is placed early");
  game(s, "G", "C");
  s.run(0.6);
  assert.ok(!s.e.voices().some((v) => v.id === first.id), "the unheard piece is dropped");
  const cur = s.e.voices().find((v) => v.id === s.e.lanes()[0].cur);
  assert.equal(cur.segment, "c1");
});

test("switch tracks follow the game sync until their piece is committed", () => {
  const s = setup((w) => {
    w.nodes.tb1 = { SwitchParams: { uGroupID: "S", uDefaultSwitch: "s0", arSwitchAssoc: ["s0", "s1"] } };
  });
  s.run(3.2);
  game(s, "G", "B");
  assert.deepEqual(s.e.voices().find((v) => v.segment === "b1").takes, { tb1: "0" });
  game(s, "S", "s1", 3.5);
  assert.deepEqual(s.e.voices().find((v) => v.segment === "b1").takes, { tb1: "1" });
  s.run(4.5);
  game(s, "S", "s0");
  s.run(6);
  const b1 = voicesOf(s.seen, "b1")[0];
  assert.equal(b1.takes.tb1, "1", "frozen once committed");
  assert.deepEqual(b1.sync.groups, { G: "B", I: "Low", S: "s0", H: "X" }, "the sync it entered under");
});

test("sequence tracks step their counter, which is engine state", () => {
  const s = setup((w) => {
    const track = w.segments.get("b1").tracks[0];
    track.trackType = { label: "Sequence" };
    track.clips.push({ ...track.clips[0], trackID: "1", sourceID: "m2" });
  }, { sync: { G: "B" } });
  s.run(30);
  const takes = voicesOf(s.seen, "b1").map((v) => v.takes.tb1);
  assert.deepEqual(takes.slice(0, 4), ["0", "1", "0", "1"]);
  assert.equal(s.e.snapshot().sequences.tb1, takes.length);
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
  const s = setup((w) => {
    const items = w.nodes.PA.pPlayList[0].AkMusicRanSeqPlaylistItem.pPlayList.AkMusicRanSeqPlaylistItem;
    items.forEach((item, i) => (item.playlistItemID = String(100 + i)));
    const r = rule("PA", "Immediate");
    r.AkMusicTransDstRule.uJumpToID = "101";
    w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(r);
  }, { sync: { G: "B" } });
  s.run(2);
  game(s, "G", "A");
  s.run(40);
  assert.deepEqual(entered(s.log).slice(0, 3), ["b1", "a2", "a1"]);
  assert.equal(s.e.stats()["jump to item"], 1);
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

// ── Extensions ───────────────────────────────────────────────────────────

test("repeat policy plays the current piece again until it is changed", () => {
  const s = setup(null, { before: (e, cmd) => cmd({ type: "setLanePolicy", root: "MUSIC", policy: "repeat" }) });
  s.run(12);
  assert.deepEqual(entered(s.log), ["a1", "a1"]);
  assert.equal(s.log.filter((n) => n.kind === "pieceEntered" && n.repeat).length, 1);
  s.cmd({ type: "setLanePolicy", root: "MUSIC", policy: "follow" });
  s.run(17.3);
  assert.deepEqual(entered(s.log), ["a1", "a1", "a2"]);
});

test("finish policy plays the outro out and ends the lane", () => {
  const s = setup(null, { sync: { G: "K" } });
  s.run(1);
  s.cmd({ type: "setLanePolicy", root: "MUSIC", policy: "finish" });
  s.run(9.5);
  const g1 = voicesOf(s.seen, "g1").filter((v) => v.everCommitted);
  assert.equal(g1.length, 1, "nothing follows");
  assert.ok(!g1[0].points.some(([, v]) => v === 0), "not cut at the exit");
  s.run(11);
  const stop = s.log.find((n) => n.kind === "laneStopped" && n.root === "MUSIC");
  assert.equal(stop.reason, "finished");
  assert.equal(stop.at, S(10.05));
  assert.deepEqual(s.e.lanes().map((l) => l.root), ["CTRL"]);
});

test("leaving finish during the outro starts the next piece cleanly", () => {
  const s = setup(null, { sync: { G: "F" } });
  s.run(1);
  s.cmd({ type: "setLanePolicy", root: "MUSIC", policy: "finish" });
  s.run(6.5);
  s.cmd({ type: "setLanePolicy", root: "MUSIC", policy: "follow" });
  s.run(7);
  assert.deepEqual(entered(s.log), ["f1", "f2"]);
  const [f2] = voicesOf(s.seen, "f2").filter((v) => v.everCommitted);
  assert.equal(f2.offset, 0, "from the beginning rather than clipped");
  assert.equal(f2.start, S(6.55));
});

test("again restarts an exhausted audible playlist; without it the lane goes idle", () => {
  const finite = (w) => (w.nodes.PA.pPlayList[0].AkMusicRanSeqPlaylistItem.Loop = "1");
  const plain = setup(finite);
  plain.run(40);
  assert.deepEqual(entered(plain.log), ["a1", "a2"]);
  assert.ok(plain.log.some((n) => n.kind === "laneIdle" && n.root === "MUSIC"));
  const again = setup(finite, { before: (e, cmd) => cmd({ type: "setLanePolicy", root: "MUSIC", again: true }) });
  again.run(40);
  assert.deepEqual(entered(again.log).slice(0, 3), ["a1", "a2", "a1"]);
});

test("a sync override leaves at the exit cue whatever the rule says", () => {
  const s = setup();
  s.run(7.2);
  s.cmd({ type: "setState", group: "G", value: "B", override: "ExitMarker", overrideRoots: ["MUSIC"] });
  const [p] = planned(s.log);
  assert.equal(p.sync, "ExitMarker");
  assert.equal(p.override, true);
  s.run(9.3);
  assert.equal(voicesOf(s.seen, "b1")[0].start, S(9.05), "at the exit cue, not the next bar");
  assert.ok(!voicesOf(s.seen, "a2").some((v) => v.everCommitted), "the queued piece never starts");
  assert.deepEqual(entered(s.log), ["a1", "b1"]);
});

test("a lane can start at a given playlist segment with given takes", () => {
  const s = setup(null, {
    sync: { G: "A", I: "Low" },
    before: (e, cmd) => cmd({ type: "startLane", root: "MUSIC", target: "PA", segment: "a2", takes: { ta2: "0" }, keepUntilEntered: true }),
  });
  s.run(24);
  assert.deepEqual(entered(s.log), ["a2", "a1"]);
  assert.deepEqual(voicesOf(s.seen, "a2")[0].takes, { ta2: "0" });
  assert.equal(voicesOf(s.seen, "a2")[0].start, S(0.05));
});

test("postEvent can skip its game-sync effects and keep listener values", () => {
  const w = world();
  const e = new MusicEngine({ ...w, seed: 1 });
  e.command({ type: "setGameSync", groups: { G: "B", I: "Low" } });
  e.command({ type: "postEvent", event: "START", skipGameSync: true });
  assert.deepEqual(e.gameSync().groups, { G: "B", I: "Low" });
  const k = new MusicEngine({ ...w, seed: 1 });
  k.command({ type: "setState", group: "G", value: "C" });
  k.command({ type: "postEvent", event: "START", keep: ["G"] });
  assert.deepEqual(k.gameSync().groups, { G: "C", I: "Low" });
});

test("a protected opening drops only the first controller cue that would move the music", () => {
  const s = setup((w) => {
    const clips = w.segments.get("ch1").tracks[0].clips;
    clips.push({ ...clips.at(-1), fPlayAt: "1500" });
  }, {
    sync: { G: "A", I: "High" },
    before: (e, cmd) => cmd({ type: "startLane", root: "MUSIC", target: "PA", segment: "a1", takes: {}, keepUntilEntered: true }),
  });
  s.log.length = 0;
  s.cmd({ type: "startLane", root: "CTRL", protectOpening: { root: "MUSIC", target: "PA" } });
  s.run(1);
  assert.equal(s.e.gameSync().groups.G, "A");
  s.run(2);
  assert.equal(s.e.gameSync().groups.G, "B");
  s.run(6);
  assert.ok(entered(s.log).includes("b1"));
});

test("a lane kept on a stage while its input resolves elsewhere follows later input", () => {
  const s = setup((w) => {
    const clip = w.segments.get("ch1").tracks[0].clips.at(-1);
    w.segments.get("cl").tracks[0].clips.push({ ...clip, eventID: "SET_A" });
    w.nodes.SET_A = { type: "CAkEvent", actions: ["s1"] };
  }, {
    sync: { G: "A", I: "High" },
    before: (e, cmd) => cmd({ type: "startLane", root: "MUSIC", target: "PA", segment: "a1", takes: {}, keepUntilEntered: true }),
  });
  s.cmd({ type: "startLane", root: "CTRL", target: "PL", keepWhileResolving: "PH" });
  s.run(1);
  assert.equal(s.e.lanes().find((l) => l.root === "CTRL").target, "PL");
  assert.deepEqual(s.e.gameSync().groups, { G: "A", I: "High" });
  game(s, "I", "Low");
  s.run(2);
  game(s, "I", "High");
  s.run(8);
  assert.ok(entered(s.log).includes("b1"));
});

test("a deferral moves a pending transition so it starts no earlier than asked", () => {
  const s = setup();
  s.run(3.2);
  game(s, "G", "B");
  const [p] = planned(s.log);
  assert.equal(p.commitAt, S(4.05));
  s.run(4.05);
  s.cmd({ type: "defer", root: "MUSIC", until: S(6) });
  const retimed = s.log.find((n) => n.kind === "transitionRetimed");
  assert.equal(retimed.boundary, S(7.05));
  assert.equal(retimed.startAt, S(7.05));
  assert.deepEqual(retimed.voices, p.voices, "the planned voices keep their ids");
  s.run(8);
  assert.equal(voicesOf(s.seen, "b1")[0].start, S(7.05));
  assert.equal(voicesOf(s.seen, "a1")[0].stopAt, S(7.05));
  assert.equal(s.e.stats().deferred, 1);
});

test("a deferral moves an unstarted first piece and what follows it", () => {
  const s = setup();
  s.cmd({ type: "defer", root: "MUSIC", until: S(2) });
  s.run(12);
  const [a1] = voicesOf(s.seen, "a1"),
    [a2] = voicesOf(s.seen, "a2");
  assert.equal(a1.start, S(2));
  assert.equal(a2.entryAt, S(11));
});

test("hold keeps the queued piece from starting; released late, it starts part-way", () => {
  const s = setup();
  s.cmd({ type: "setLanePolicy", root: "MUSIC", hold: true }, 1);
  s.run(10);
  assert.deepEqual(entered(s.log), ["a1"]);
  assert.ok(!voicesOf(s.seen, "a2")[0].everCommitted);
  s.cmd({ type: "setLanePolicy", root: "MUSIC", hold: false });
  s.run(11);
  const [a2] = voicesOf(s.seen, "a2");
  assert.deepEqual(entered(s.log), ["a1", "a2"]);
  assert.equal(a2.start, S(10.05));
  assert.equal(a2.offset, S(1.5));
  assert.equal(s.e.stats()["started late"], 1);
});

// ── Determinism ──────────────────────────────────────────────────────────

// A busy scenario: logic cue moving the music, delayed effects, stingers,
// a random playlist, a deferral.
const busyWorld = (w) => {
  accent({ SyncPlayAt: { label: "NextBeat" }, DontRepeatTime: "500" })(w);
  w.nodes.PB.pStingers = w.nodes.PA.pStingers;
};
const busyCommands = [
  [1.2, { type: "setSwitch", group: "I", value: "High" }],
  [2.0, { type: "postTrigger", trigger: "accent" }],
  [5.6, { type: "postTrigger", trigger: "accent" }],
  [9.0, { type: "setParameter", parameter: "fps", value: 30 }],
  [12.0, { type: "setState", group: "G", value: "R" }],
  [12.0, { type: "defer", root: "MUSIC", until: S(15) }],
  [20.0, { type: "setState", group: "G", value: "C", override: "ExitMarker" }],
  [21.0, { type: "resetParameter", parameter: "fps" }],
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
  assert.ok(big.log.some((n) => n.kind === "transitionRetimed"));
});

test("snapshot and restore continue exactly as the uninterrupted run", () => {
  const whole = busy();
  const times = [S(0.05), S(3.05), S(5), S(5.05), S(9.05), S(12.5), S(13), S(20.5), S(33.333)];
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
