import test from "node:test";
import assert from "node:assert/strict";
import { Conductor, cueHash } from "../public/conductor.js";

const ENTRY = "43573010",
  EXIT = "1539036744";
const meter = {
  fGridPeriod: "1000.0",
  fGridOffset: "0.0",
  fTempo: "120.0",
  uTimeSigNumBeatsBar: "4",
  uTimeSigBeatValue: "4",
  bMeterInfoFlag: "1",
};

// A music switch container from rows of [key per group..., child].
function sw(groups, rows, rules = []) {
  const level = (rs, d) => ({
    Node: [...new Set(rs.map((r) => r[d]))].map((key) => {
      const mine = rs.filter((r) => r[d] === key);
      return d === groups.length - 1
        ? { key, audioNodeId: mine[0].at(-1) }
        : { key, pNodes: level(mine, d + 1) };
    }),
  });
  return {
    type: "CAkMusicSwitchCntr",
    pArguments: {
      AkGameSync: groups.map(([ulGroup, label]) => ({
        ulGroup,
        eGroupType: { label },
      })),
    },
    AkDecisionTree: { pNodes: { Node: { key: "0", pNodes: level(rows, 0) } } },
    pRules: { AkMusicTransitionRule: rules },
    AkMeterInfo: meter,
    children: [...new Set(rows.map((r) => r.at(-1)))],
  };
}
const rule = (dst, sync, o = {}) => ({
  srcID: "-1",
  dstID: dst,
  AkMusicTransSrcRule: {
    transitionTime: String(o.fadeOut ?? 0),
    eFadeCurve: { label: "Linear" },
    iFadeOffset: "0",
    eSyncType: { label: sync },
    uCueFilterHash: o.filter ?? "0",
    bPlayPostExit: "1",
  },
  AkMusicTransDstRule: {
    transitionTime: String(o.fadeIn ?? 0),
    eFadeCurve: { label: "Linear" },
    iFadeOffset: "0",
    uCueFilterHash: "0",
    uJumpToID: "0",
    eJumpToType: { label: "StartOfPlaylist" },
    eEntryType: { label: o.entry ?? "EntryMarker" },
    bPlayPreEntry: "1",
    bDestMatchSourceCueName: "0",
  },
  AllocTransObjectFlag: "0",
});
const action = (type, action, delay) => ({
  type,
  action,
  ...(delay && {
    pProps: { AkPropBundle: [{ pID: { label: "DelayTime" }, pValue: delay }] },
  }),
});
const setState = (group, value, delay) =>
  action(
    "CAkActionSetState",
    { ulStateGroupID: group, ulTargetStateID: value },
    delay,
  );

function world() {
  const nodes = {},
    segments = new Map();
  function segment(
    id,
    ms,
    { entry = 0, exit = ms, marks = [], silent, events = [] } = {},
  ) {
    nodes[id] = { type: "CAkMusicSegment", AkMeterInfo: meter };
    segments.set(id, {
      id,
      durationMs: ms,
      markers: {
        AkMusicMarkerWwise: [
          { id: ENTRY, fPosition: String(entry), pMarkerName: "" },
          { id: EXIT, fPosition: String(exit), pMarkerName: "" },
          ...marks.map(([name, at], i) => ({
            id: id + "m" + i,
            fPosition: String(at),
            pMarkerName: name,
          })),
        ],
      },
      tracks: [
        {
          id: "t" + id,
          clips: [
            {
              trackID: "0",
              sourceID: silent ? "s" : "m",
              eventID: "0",
              fPlayAt: "0",
              fBeginTrimOffset: "0",
              fEndTrimOffset: "0",
              fSrcDuration: String(ms),
            },
            ...events.map(([eventID, at]) => ({
              trackID: "0",
              sourceID: "0",
              eventID,
              fPlayAt: String(at),
              fBeginTrimOffset: "0",
            })),
          ],
        },
      ],
    });
  }
  const playlist = (id, items, loop = "0") => {
    nodes[id] = {
      type: "CAkMusicRanSeqCntr",
      AkMeterInfo: meter,
      children: [...new Set(items.map(([s]) => s))],
      pPlayList: [
        {
          AkMusicRanSeqPlaylistItem: {
            SegmentID: "0",
            eRSType: { label: "ContinuousSequence" },
            Loop: loop,
            pPlayList: {
              AkMusicRanSeqPlaylistItem: items.map(
                ([SegmentID, Loop = "1"]) => ({
                  SegmentID,
                  eRSType: { label: "None" },
                  Loop,
                }),
              ),
            },
          },
        },
      ],
    };
  };
  segment("a1", 9900, {
    entry: 1000,
    exit: 9000,
    marks: [
      ["ToLower", 2500],
      ["ToHigher", 4000],
    ],
  });
  segment("a2", 20000, { entry: 500, exit: 19500 });
  segment("f1", 10000, { exit: 6000 });
  segment("f2", 8000);
  segment("g1", 10000, { exit: 6000 });
  segment("b1", 8000);
  segment("c1", 8000, { entry: 500 });
  segment("d1", 8000);
  segment("cl", 4000, {
    silent: true,
    marks: [
      ["ToHigher", 1000],
      ["ToHigher", 3000],
    ],
  });
  segment("ch1", 3000, { silent: true, events: [["SET_B", 0]] });
  segment("ch2", 3000, { silent: true });
  for (const id of ["r1", "r2", "r3"]) segment(id, 4000);
  const takes = segments.get("r1").tracks[0];
  takes.trackType = { label: "Random" };
  takes.clips.push({ ...takes.clips[0], trackID: "1", sourceID: "m2" });
  const pick = (SegmentID) => ({
    SegmentID,
    eRSType: { label: "None" },
    Loop: "1",
  });
  nodes.PR = {
    type: "CAkMusicRanSeqCntr",
    AkMeterInfo: meter,
    children: ["r1", "r2", "r3"],
    pPlayList: [
      {
        AkMusicRanSeqPlaylistItem: {
          SegmentID: "0",
          eRSType: { label: "ContinuousSequence" },
          Loop: "0",
          pPlayList: {
            AkMusicRanSeqPlaylistItem: {
              SegmentID: "0",
              eRSType: { label: "StepRandom" },
              Loop: "1",
              pPlayList: {
                AkMusicRanSeqPlaylistItem: ["r1", "r2", "r3"].map(pick),
              },
            },
          },
        },
      },
    ],
  };
  playlist("PA", [["a1"], ["a2"]]);
  playlist("PF", [["f1"], ["f2"]]);
  playlist("PG", [["g1", "0"]]);
  playlist("PB", [["b1", "0"]]);
  playlist("PC", [["c1", "0"]]);
  playlist("PD", [["d1", "0"]]);
  playlist("PL", [["cl", "0"]]);
  playlist("PH", [["ch1"], ["ch2", "0"]]);
  nodes.MUSIC = sw(
    [["G", "State"]],
    [
      ["A", "PA"],
      ["B", "PB"],
      ["C", "PC"],
      ["D", "PD"],
      ["R", "PR"],
      ["F", "PF"],
      ["K", "PG"],
    ],
    [
      rule("PB", "NextBar"),
      rule("PC", "ExitMarker"),
      rule("PD", "NextUserMarker", { filter: cueHash("ToHigher") }),
    ],
  );
  nodes.CTRL = sw(
    [["I", "Switch"]],
    [
      ["Low", "PL"],
      ["High", "PH"],
    ],
    [rule("PH", "NextUserMarker", { filter: cueHash("tohigher") })],
  );
  for (const [id, n] of Object.entries(nodes))
    for (const c of n.children ?? []) nodes[c].parent = [id];
  Object.assign(nodes, {
    START: { type: "CAkEvent", actions: ["p1", "p2", "s1", "s2", "s3"] },
    p1: action("CAkActionPlay", { idExt: "MUSIC" }),
    p2: action("CAkActionPlay", { idExt: "CTRL" }),
    s1: setState("G", "A"),
    s2: action("CAkActionSetSwitch", {
      ulSwitchGroupID: "I",
      ulSwitchStateID: "Low",
    }),
    s3: setState("H", "X", "5000"),
    SET_B: { type: "CAkEvent", actions: ["sb"] },
    sb: setState("G", "B"),
  });
  const settings = {
    stateGroups: { G: { transitionMs: 0 }, H: { transitionMs: 0 } },
    names: {
      G: "MUS_Situation",
      B: "MUS_Situation_Battle",
      I: "MUS_Intensity",
    },
  };
  return {
    nodes,
    segments,
    settings,
    media: {
      m: { audio: "m.ogg" },
      m2: { audio: "m2.ogg" },
      s: { silent: true },
    },
  };
}

class Param {
  constructor() {
    this.value = 1;
    this.events = [];
  }
  setValueAtTime(v, t) {
    this.events.push(["set", v, t]);
  }
  linearRampToValueAtTime(v, t) {
    this.events.push(["ramp", v, t]);
  }
  cancelScheduledValues(t) {
    this.events = this.events.filter((e) => e[2] < t);
  }
  cancelAndHoldAtTime(t) {
    this.cancelScheduledValues(t);
  }
}
class FakePlayer {
  constructor() {
    this.voices = [];
    this.ended = [];
    this.syncs = [];
    this.sync = { groups: {}, parameters: {} };
  }
  activate() {
    this.ctx = { currentTime: 0 };
  }
  prepare(segment) {
    if (segment.broken) throw Error("This selection has no resolved audio.");
    return { segment };
  }
  schedule(prepared, start, offset) {
    const voice = {
      id: prepared.segment.id,
      start,
      offset,
      master: { gain: new Param() },
      layers: new Map(),
    };
    this.voices.push(voice);
    return voice;
  }
  end(voice) {
    this.ended.push(voice);
  }
  stop() {}
  gameSync(sync) {
    this.syncs.push(sync);
    this.sync = sync;
  }
  outputBus() {
    return (this.out ??= { gain: { value: 1 } });
  }
}

async function setup(
  tweak,
  { player = new FakePlayer(), before, ...options } = {},
) {
  const w = world();
  tweak?.(w);
  let t = 0;
  const c = new Conductor({
    player,
    ...w,
    events: [
      { id: "START", name: "Play_Global_Music" },
      { id: "SET_B", name: "Set_B" },
    ],
    clock: () => t,
    random: () => 0,
    ...options,
  });
  before?.(c);
  const run = (to) => {
    for (; t < to - 1e-9; t = Math.round((t + 0.1) * 10) / 10) c.tick(t);
    t = to;
    c.tick(t);
  };
  await c.begin();
  return { c, player, run, at: () => t, set: (x) => (t = x) };
}
const voicesOf = (player, id) => player.voices.filter((v) => v.id === id);
const near = (a, b, msg) =>
  assert.ok(Math.abs(a - b) < 1e-6, msg + ": " + a + " vs " + b);
const logged = (c, re) => c.log.some((e) => re.test(e.text));
const ids = (c) => c.entries.map((e) => e.segmentId);

test("brick choices rank unheard segments, then prior offers, using only preceding entries", async () => {
  const { c, run } = await setup();
  run(1);
  const first = c.entries[0];
  const b = first.choices.get("G=B");
  first.choices = new Map([[b.id, b]]);
  first.records.set("bridge", { segmentId: "c1" });
  first.records.set("another", { segmentId: "r1" });
  c.entries.push({ segmentId: "d1" }); // Ahead of the brick being built.
  const choices = c.shortlist(1, first.segmentId);
  const ids = choices.map(c => c.id);
  assert.ok(ids.indexOf("G=D") < ids.indexOf("G=B"));
  assert.ok(ids.indexOf("G=B") < ids.indexOf("G=R"));
  assert.ok(ids.indexOf("G=R") < ids.indexOf("G=C"));
  assert.equal(choices.find(c => c.id === "G=D").historyLabel, "Unheard music");
  assert.match(choices.find(c => c.id === "G=B").historyLabel, /Offered before/);
});
// What the game does on its own, as an event would.
const game = (c, group, value) =>
  c.apply([{ kind: "group", id: group, value, delayMs: 0 }]);

test("playlist pieces chain with the next entry cue on the current exit cue", async () => {
  const { c, player, run } = await setup();
  run(8);
  const [a1] = voicesOf(player, "a1"),
    [a2] = voicesOf(player, "a2");
  near(a1.start, 0.05, "first piece starts at once");
  near(a2.start + 0.5, a1.start + 9, "entry on exit");
  assert.equal(voicesOf(player, "cl").length, 0, "logic plays no audio");
});

test("playlist fades follow the source exit and incoming pre-entry", async () => {
  const { c, run } = await setup(w => {
    const r = rule("a2", "ExitMarker", { fadeOut: 500, fadeIn: 500 });
    r.AkMusicTransSrcRule.iFadeOffset = "500";
    r.AkMusicTransDstRule.iFadeOffset = "-500";
    w.nodes.PA.pRules = { AkMusicTransitionRule: r };
  });
  run(10);
  const [a, b] = c.records().map(e => e.items[0]);
  near(a.points.at(-1)[0], 9.5, "source fade ends after exit");
  near(a.end, 9.5, "source stops at fade end");
  near(b.points.at(-1)[0], 9, "destination fade ends at entry");
});

test("triggered stingers use the host grid, survive restore and respect cooldown", async () => {
  const { c, run, player } = await setup(w => {
    w.nodes.PA.pStingers = { CAkStinger: { TriggerID: "accent", SegmentID: "d1",
      SyncPlayAt: { label: "NextGrid" }, DontRepeatTime: "3000", numSegmentLookAhead: "0" } };
    w.nodes.accentEvent = { type: "CAkEvent", actions: ["trigger"] };
    w.nodes.trigger = action("CAkActionTrigger", { idExt: "accent" });
  });
  run(2.2);
  c.post("accentEvent", c.now);
  c.post("accentEvent", c.now);
  run(3.5);
  const overlays = () => c.records()[0].items.filter(i => i.kind === "stinger");
  assert.equal(overlays().length, 1);
  near(overlays()[0].start, 3, "entry placed on the grid");
  assert.equal(voicesOf(player, "d1").length, 1);
  const at = c.at();
  c.loadLog(c.saveLog());
  c.seek(at.index, at.seconds);
  await c.playPause();
  run(3.7);
  c.post("accentEvent", c.now);
  assert.equal(overlays().length, 1);
  assert.equal(voicesOf(player, "d1").length, 2, "active accent restored");
  assert.deepEqual(ids(c), ["a1"]);
  const rendered = [];
  class RecordingPlayer extends FakePlayer {
    schedule(...args) {
      const voice = super.schedule(...args);
      rendered.push(voice);
      return voice;
    }
  }
  await c.render({ Renderer: RecordingPlayer, Context: class {
    startRendering() { return { getChannelData: () => new Float32Array(1) }; }
  } });
  assert.deepEqual(rendered.filter(v => v.id === "d1").map(v => v.start), [3]);
});

test("LastExitTime returns to the source sync position across save and load", async () => {
  const { c, run } = await setup(w => {
    w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(rule("PA", "Immediate", { entry: "LastExitTime" }));
  });
  run(3.2);
  game(c, "G", "B");
  run(6);
  const at = c.at();
  c.loadLog(c.saveLog());
  c.seek(at.index, at.seconds);
  await c.playPause();
  c.setCondition("G", "A");
  run(7);
  assert.deepEqual(ids(c), ["a1", "b1", "a1"]);
  near(c.entries[2].records.get("main").offset, 5, "resumes at last exit");
});

test("a first LastExitTime visit aligns the destination entry cue", async () => {
  const { c, run } = await setup(w => {
    w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(rule("PC", "NextGrid", { entry: "LastExitTime" }));
  });
  run(2.2);
  game(c, "G", "C");
  run(3.5);
  assert.deepEqual(ids(c), ["a1", "c1"]);
  near(c.entries[1].main.entryAt - c.entries[1].main.origin, 0.5, "uses authored entry");
});

test("a filtered stinger cue in the next segment requires look-ahead", async () => {
  for (const lookAhead of [0, 1]) {
    const { c, run } = await setup(w => {
      w.segments.get("a2").markers.AkMusicMarkerWwise.push({
        id: "1001", pMarkerName: "Accent", fPosition: "2000",
      });
      w.nodes.PA.pStingers = { CAkStinger: { TriggerID: "accent", SegmentID: "d1",
        SyncPlayAt: { label: "NextUserMarker" }, uCueFilterHash: cueHash("Accent"),
        numSegmentLookAhead: String(lookAhead) } };
    });
    run(7);
    c.apply([{ kind: "trigger", id: "accent" }]);
    const accents = c.records()[0].items.filter(item => item.kind === "stinger");
    assert.equal(accents.length, lookAhead);
    if (lookAhead) near(accents[0].start, 10.5, "uses matching next-segment marker");
  }
});

test("every music piece is a log entry; transition pieces and logic are not", async () => {
  const { c, run } = await setup((w) => {
    w.nodes.tr = {
      type: "CAkMusicSegment",
      AkMeterInfo: meter,
      parent: ["MUSIC"],
    };
    w.segments.set("tr", {
      ...w.segments.get("b1"),
      id: "tr",
      durationMs: 2000,
      markers: { AkMusicMarkerWwise: [{ id: EXIT, fPosition: "2000" }] },
    });
    const r = rule("PB", "NextBar", { fadeOut: 1000 });
    r.AllocTransObjectFlag = "1";
    r.AkMusicTransitionObject = {
      segmentID: "tr",
      fadeInParams: { transitionTime: "0", iFadeOffset: "0" },
      fadeOutParams: { transitionTime: "0", iFadeOffset: "0" },
      bPlayPreEntry: "1",
      bPlayPostExit: "1",
    };
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = r;
  });
  run(9.3);
  assert.deepEqual(ids(c), ["a1", "a2"]);
  const s = c.snapshot();
  assert.deepEqual(
    s.entries.map((e) => e.state),
    ["past", "current"],
  );
  assert.equal(s.current.index, 1);
  game(c, "G", "B");
  run(14);
  assert.deepEqual(ids(c), ["a1", "a2", "b1"], "the bridge is no entry");
  assert.ok(!c.entries.some((e) => /^c/.test(e.segmentId)));
});

test("the default carries on and locks before the exit", async () => {
  const { c, player, run } = await setup();
  run(1);
  let e = c.snapshot().entries[0];
  assert.equal(e.selected, "carry");
  assert.equal(e.isDefault, true);
  assert.equal(e.options[0].label, "Carry on · Part 2 of 2");
  assert.ok(
    e.options.some((o) => o.id === "G=B" && o.label === "Situation: Battle"),
  );
  run(7);
  assert.equal(c.snapshot().entries[0].locked, false);
  run(7.2);
  assert.equal(c.snapshot().entries[0].locked, true);
  run(9.3);
  assert.deepEqual(ids(c), ["a1", "a2"]);
  assert.equal(voicesOf(player, "a2").length, 1);
});

test("a pick is heard at the exit cue even when the rule says next bar, and then locks", async () => {
  const { c, player, run } = await setup();
  run(3);
  c.choose(0, "G=C");
  run(5);
  c.choose(0, "G=B");
  let e = c.snapshot().entries[0];
  assert.equal(e.selected, "G=B");
  assert.equal(e.isDefault, false);
  assert.equal(c.sync.groups.G, "A", "not applied before the commit point");
  run(7.2);
  assert.equal(c.snapshot().entries[0].locked, true);
  assert.equal(c.sync.groups.G, "B");
  run(9.3);
  near(
    voicesOf(player, "b1")[0].start,
    9.05,
    "at the exit cue, not the next bar",
  );
  assert.equal(
    voicesOf(player, "a2").length,
    0,
    "the queued piece never starts",
  );
  assert.equal(voicesOf(player, "c1").length, 0);
  assert.deepEqual(ids(c), ["a1", "b1"]);
});

test("a pick after the commit point applies at once", async () => {
  const { c, player, run } = await setup();
  run(8);
  assert.equal(c.snapshot().entries[0].locked, true);
  c.choose(0, "G=C");
  run(9.3);
  near(voicesOf(player, "c1")[0].start + 0.5, 9.05, "entry on the exit cue");
  assert.deepEqual(ids(c), ["a1", "c1"]);
});

test("wait mode repeats the same entry until a pick", async () => {
  const { c, player, run } = await setup(null, {
    before: (c) => c.setDecisionMode("wait"),
  });
  run(1);
  assert.equal(c.snapshot().entries[0].selected, null);
  run(12);
  assert.deepEqual(ids(c), ["a1"]);
  assert.equal(c.snapshot().entries[0].holding, true);
  assert.equal(voicesOf(player, "a1").length, 2);
  c.choose(0, "carry");
  run(17.3);
  assert.deepEqual(ids(c), ["a1", "a2"]);
  assert.equal(c.snapshot().entries[0].holding, false);
});

test("a game event moving the music ends the entry early", async () => {
  const { c, run } = await setup();
  run(3.2);
  game(c, "G", "B");
  run(5.3);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  near(c.snapshot().entries[0].position, 5, "left at the bar");
});

test("delayed effects of an event happen later", async () => {
  const { c, run } = await setup();
  run(4.9);
  assert.equal(c.sync.groups.H, undefined);
  run(5.1);
  assert.equal(c.sync.groups.H, "X");
});

test("an event cue in the logic lane changes a state that moves the music", async () => {
  const { c, player, run } = await setup();
  run(1.2);
  game(c, "I", "High");
  run(3);
  assert.equal(c.sync.groups.G, "A", "not before the controller's cue");
  run(3.3);
  assert.equal(c.sync.groups.G, "B");
  assert.equal(player.syncs.at(-1).groups.G, "B", "layers told");
  run(5.3);
  assert.deepEqual(ids(c), ["a1", "b1"]);
});

test("seeking back replays the log and keeps later entries with their choices", async () => {
  const { c, player, run } = await setup();
  run(12);
  c.choose(1, "G=B");
  run(37);
  assert.deepEqual(ids(c), ["a1", "a2", "b1", "b1"]);
  const before = c.entries.map((e) => e.id);
  c.seek(1, 5);
  const s = c.snapshot();
  assert.deepEqual(
    s.entries.map((e) => e.state),
    ["past", "current", "ahead", "ahead"],
  );
  near(s.current.position, 5, "from five seconds in");
  const a2 = voicesOf(player, "a2").at(-1);
  near(a2.offset, 5, "offset");
  run(37 + 16);
  assert.deepEqual(
    c.entries.map((e) => e.id),
    before,
    "same entries",
  );
  assert.equal(c.entries[1].selected, "G=B", "choice replayed");
  assert.equal(c.snapshot().current.index, 2);
});

test("random playlists and takes come out the same when replayed", async () => {
  const { c, run } = await setup(null, {
    random: () => 0.37,
    before: (c) => c.setCondition("G", "R"),
  });
  run(30);
  const first = c.entries.map((e) => [e.id, e.segmentId, e.record.takes]);
  assert.ok(first.length >= 7);
  assert.ok(new Set(first.map((x) => x[1])).size > 1, "it is random");
  c.seek(1, 0);
  run(60);
  const again = c.entries
    .slice(0, first.length)
    .map((e) => [e.id, e.segmentId, e.record.takes]);
  assert.deepEqual(again, first);
});

test("choosing differently in an older entry drops the later ones and plays on from it", async () => {
  const { c, player, run } = await setup();
  run(30);
  assert.deepEqual(ids(c), ["a1", "a2", "a1"]);
  c.choose(0, "G=C");
  assert.deepEqual(ids(c), ["a1"]);
  assert.equal(c.snapshot().current.index, 0);
  const a1 = voicesOf(player, "a1").at(-1);
  near(a1.start, 30.05, "entry 0 starts again");
  run(40);
  assert.deepEqual(ids(c), ["a1", "c1"]);
});

test("changing a live condition keeps the log and reset keeps the conditions", async () => {
  const { c, run } = await setup();
  run(3);
  c.setCondition("G", "B");
  assert.equal(c.snapshot().phase, "playing");
  assert.deepEqual(ids(c), ["a1"]);
  run(8);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  c.reset();
  const s = c.snapshot();
  assert.equal(s.phase, "setup");
  assert.equal(s.entries.length, 0);
  assert.equal(s.conditions.find((x) => x.id === "G").value, "B");
});

test("pause freezes playback; stop keeps the log and play restarts the entry", async () => {
  const { c, player, run, set } = await setup();
  run(10);
  await c.playPause();
  assert.equal(c.snapshot().phase, "paused");
  const voices = player.voices.length;
  run(40);
  assert.equal(player.voices.length, voices, "nothing new while paused");
  assert.deepEqual(ids(c), ["a1", "a2"]);
  set(10); // a suspended audio clock has not moved
  await c.playPause();
  assert.equal(c.snapshot().phase, "playing");
  c.stop();
  assert.equal(c.snapshot().phase, "stopped");
  assert.equal(c.snapshot().entries.length, 2);
  assert.ok(player.voices.every((v) => player.ended.includes(v)));
  c.seek(0, 3);
  assert.equal(c.snapshot().current.index, 0);
  await c.playPause();
  const a1 = voicesOf(player, "a1").at(-1);
  near(a1.offset, 3, "plays from the seek");
});

test("the outgoing row follows a grid transition's fade through its scheduled end", async () => {
  const { c, run } = await setup((w) => {
    const r = rule("PB", "NextGrid", { fadeOut: 2000 });
    r.AkMusicTransSrcRule.iFadeOffset = "2000";
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = r;
  });
  run(3.2);
  game(c, "G", "B");
  run(4.5);
  const source = c.entries[0];
  const record = source.records.get("main");
  near(record.points.at(-17)[0], source.endPos, "fade begins at handoff");
  near(record.stop, source.endPos + 2, "fade ends at offset");
  const row = () => c.snapshot().entries[0];
  assert.equal(row().fading, true);
  near(row().position, 4.5 - source.anchor, "outgoing row advances");
  run(7);
  assert.equal(row().fading, false);
  near(row().position, record.stop, "outgoing row stops at silence");
});

test("a zero-offset source fade finishes on the handoff grid point", async () => {
  const { c, run } = await setup((w) => {
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = rule("PB", "NextBar", { fadeOut: 1000 });
  });
  run(3.2);
  game(c, "G", "B");
  run(4.4);
  const record = c.entries[0].records.get("main");
  near(record.stop, 5, "stop on the bar");
  near(record.points.at(-17)[0], 4, "fade starts before the bar");
  run(6);
  near(c.snapshot().entries[0].position, 5, "row stops at the handoff");
});

test("download records keep each entry's timing, overlaps and cuts", async () => {
  const { c, run } = await setup();
  run(3.2);
  game(c, "G", "B");
  run(6);
  c.choose(1, "G=C");
  run(14);
  assert.deepEqual(ids(c), ["a1", "b1", "c1"]);
  const [a, b, d] = c.records();
  near(a.at, 0, "first");
  near(b.at, 5, "b1 starts on the bar");
  near(d.at, 12.5, "c1's entry lands on b1's exit");
  const main = (r) => r.items.find((x) => x.rel === 0 && x.kind === "segment");
  near(main(a).end, 5, "a1 cut at the bar");
  near(c.snapshot().entries[0].position, 5, "cut row stops at the bar");
  near(main(b).start, 5, "b1 start");
  near(main(b).end, 13, "b1 plays its post-exit");
  near(main(d).start, 12.5, "c1 pre-entry overlaps");
});

test("audio that fails to load plays silently and errors never stop the clock", async () => {
  const errors = [];
  const { c, player, run } = await setup(
    (w) => (w.segments.get("a2").broken = true),
    { onError: (e) => errors.push(e) },
  );
  run(10);
  assert.ok(logged(c, /Could not load the audio/));
  assert.deepEqual(ids(c), ["a1", "a2"]);
  player.gameSync = () => {
    throw Error("boom");
  };
  game(c, "G", "B");
  player.gameSync = () => {};
  run(30);
  assert.equal(c.snapshot().phase, "playing");
  assert.equal(errors.length, 1);
  assert.equal(errors[0].message, "boom");
});

test("a situation with nothing to play is silent and says so", async () => {
  const { c, player } = await setup(null, {
    before: (c) => c.setCondition("G", "Z"),
  });
  assert.equal(voicesOf(player, "a1").length, 0);
  assert.ok(logged(c, /nothing to play/));
});

// Every audible piece gets a recording of its own: 10 s of stereo, 3.84 MB decoded.
function ownRecordings(w) {
  for (const [id, segment] of w.segments) {
    const clip = segment.tracks[0].clips[0];
    if (clip.sourceID !== "m") continue;
    clip.sourceID = "r" + id;
    w.media["r" + id] = {
      audio: id + ".wav",
      durationSeconds: 10,
      channels: 2,
    };
    segment.tracks[0].clips = segment.tracks[0].clips.filter(
      (x) => x.sourceID !== "m2",
    );
    delete segment.tracks[0].trackType;
  }
}
class DecodingPlayer extends FakePlayer {
  requests = [];
  waiting = new Map();
  held = new Map();
  buffer(path) {
    this.requests.push(path);
    return new Promise((resolve) =>
      this.waiting.set(path, () => resolve({ path })),
    );
  }
  finish(path) {
    this.waiting.get(path)();
    return new Promise((resolve) => setImmediate(resolve));
  }
  prepare(segment) {
    if (!this.held.has(segment.id)) return super.prepare(segment);
    return new Promise((resolve) =>
      this.held.set(segment.id, () => resolve({ segment })),
    );
  }
}
const MB = 1024 * 1024;

test("the first piece of each option is decoded ahead, one recording at a time, and a choice uses it", async () => {
  const player = new DecodingPlayer();
  const { c, run } = await setup(ownRecordings, {
    player,
    warmBytes: 100 * MB,
  });
  assert.equal(player.pinned, c.warm.pinned);
  run(1);
  assert.equal(player.requests.length, 1, "one at a time");
  for (let k = 0; k < 6; k++) {
    await player.finish(player.requests[k]);
    run(1.2 + k * 0.2);
  }
  assert.deepEqual([...player.requests].sort(), [
    "b1.wav",
    "c1.wav",
    "d1.wav",
    "f1.wav",
    "g1.wav",
    "r1.wav",
  ]);
  c.choose(0, "G=B");
  run(7.2);
  assert.equal(c.stats["decoded ahead"], 1);
  run(9.3);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  assert.equal(player.requests.filter((r) => r === "b1.wav").length, 1);
  c.stop();
  assert.equal(c.warm.pinned.size, 0);
});

test("decoding ahead stays within its memory allowance", async () => {
  const player = new DecodingPlayer();
  const { c, run } = await setup(ownRecordings, { player, warmBytes: 5 * MB });
  run(1);
  await player.finish(player.requests[0]);
  run(3);
  assert.equal(player.requests.length, 1, "only one 3.84 MB recording fits");
  assert.equal(c.warm.plans.size, 1);
});

test("audio the music needs next is loaded before anything is decoded ahead", async () => {
  const player = new DecodingPlayer();
  player.held.set("a2", null);
  const { run } = await setup(ownRecordings, { player, warmBytes: 100 * MB });
  run(2);
  assert.equal(player.requests.length, 0, "a2 is still loading");
  player.held.get("a2")();
  await new Promise((resolve) => setImmediate(resolve));
  run(2.2);
  assert.equal(player.requests.length, 1);
});

test("nothing is decoded ahead unless an allowance is given", async () => {
  const player = new DecodingPlayer();
  const { run } = await setup(ownRecordings, { player });
  run(3);
  assert.equal(player.requests.length, 0);
});

// F: a piece with an outro that leads on to another piece. K: one that loops.
const situation =
  (value) =>
  (extra = {}) => ({
    ...extra,
    before: (c) => {
      c.setCondition("G", value);
      extra.before?.(c);
    },
  });
const finishWorld = situation("F"),
  loopWorld = situation("K");

test("the preview follows selections before commitment and matches the random handoff", async () => {
  const { c, run } = await setup(null, { label: id => id });
  run(1);
  const preview = () => c.snapshot().nextTrackName;
  const log = c.saveLog();
  assert.equal(preview(), "PA · Part 2 of 2");
  c.choose(0, "G=B");
  assert.equal(preview(), "PB · Part 1");
  c.choose(0, "carry");
  assert.equal(preview(), "PA · Part 2 of 2");
  c.setCondition("G", "B");
  assert.equal(preview(), "PB · Part 1");
  c.setCondition("G", "A");
  assert.equal(preview(), "PA · Part 2 of 2");
  c.choose(0, "G=R");
  const expected = preview();
  assert.match(expected, /^PR · Part /);
  const before = c.saveLog();
  for (let i = 0; i < 10; i++) assert.equal(preview(), expected);
  assert.equal(c.saveLog(), before);
  assert.equal(JSON.parse(log).entries.length, 1);
  run(10);
  assert.equal(c.snapshot().current.name, expected);
});

test("Finish hides the preview and Play it again previews the same name", async () => {
  const { c, run } = await setup(null, loopWorld());
  run(1);
  assert.equal(c.snapshot().nextTrackName, null);
  c.choose(0, "carry");
  const expected = c.snapshot().current.name;
  assert.equal(c.snapshot().nextTrackName, expected);
  run(7);
  assert.equal(c.snapshot().current.index, 1);
  assert.equal(c.snapshot().current.name, expected);
});

for (const paused of [false, true]) {
  test(`a manual game input replaces a queued Finish while ${paused ? "paused" : "playing"}`, async () => {
    const { c, run } = await setup(null, loopWorld());
    run(5);
    if (paused) await c.pause();
    game(c, "unused", "original");
    c.setCondition("unused", "original");
    assert.equal(c.snapshot().entries[0].selected, "finish");
    assert.ok(c.music().finish);
    if (paused) c.setParameter("intensity", 8);
    else c.setCondition("unused", "changed");
    assert.equal(c.snapshot().entries[0].selected, "carry");
    if (paused) {
      assert.equal(c.phase, "paused");
      await c.playPause();
    }
    assert.equal(c.music().finish, null);
    run(11);
    assert.deepEqual(ids(c), ["g1", "g1"]);
  });
}

test("switching from Finish to Carry on during the outro keeps the queued piece", async () => {
  const { c, player, run } = await setup(null, finishWorld());
  run(1);
  c.choose(0, "finish");
  run(6.5);
  c.choose(0, "carry");
  run(7);
  assert.deepEqual(ids(c), ["f1", "f2"]);
  const [f2] = voicesOf(player, "f2");
  near(f2.offset, 0, "starts from the beginning rather than clipping");
  near(f2.start, 6.55, "starts promptly after picking carry on");
});

test("a natural finish in the previous log cannot restart a manually stopped entry", async () => {
  const { c, run } = await setup(null, loopWorld());
  run(12);
  assert.equal(c.phase, "stopped");
  c.reset();
  await c.begin();
  run(13);
  c.stop();
  c.choose(0, "carry");
  assert.equal(c.entries[0].selected, "carry");
  assert.equal(c.phase, "stopped");
});

test("export reports the recorded piece whose audio can no longer be prepared", async () => {
  const { c, run } = await setup();
  run(10);
  c.segments.get("a2").broken = true;
  await assert.rejects(
    c.render({ Renderer: FakePlayer, Context: class {} }),
    /Could not render .*\(a2\).*no resolved audio/,
  );
  assert.equal(c.busy, null);
});

test("finish sits right after carry on, only where there is an outro, and carry on stays the default while the playlist leads elsewhere", async () => {
  const { c, run } = await setup(null, finishWorld());
  run(1);
  let e = c.snapshot().entries[0];
  assert.deepEqual(
    e.options.slice(0, 2).map((o) => o.id),
    ["carry", "finish"],
  );
  assert.equal(e.options[0].label, "Carry on · Part 2 of 2");
  assert.equal(e.selected, "carry", "the game's next piece wins");
  assert.equal(e.isDefault, true);
  run(6.3);
  assert.deepEqual(ids(c), ["f1", "f2"], "untouched: on at the exit cue");
  e = c.snapshot().entries[1];
  assert.ok(!e.options.some((o) => o.id === "finish"), "f2 exits at its end");
  assert.equal(e.selected, "carry");
});

test("finish is the default over playing a piece again", async () => {
  const { c, run } = await setup(null, loopWorld());
  run(1);
  const e = c.snapshot().entries[0];
  assert.deepEqual(
    e.options.slice(0, 2).map((o) => o.label),
    ["Play it again", "Finish"],
  );
  assert.equal(e.selected, "finish");
  assert.equal(e.isDefault, true);
});

test("left alone, a looping piece with an outro plays it out and stops", async () => {
  const { c, player, run } = await setup(null, loopWorld());
  run(9.5);
  assert.equal(c.snapshot().phase, "playing", "still in the outro");
  assert.equal(voicesOf(player, "g1").length, 1, "nothing follows");
  const [g1] = voicesOf(player, "g1");
  assert.ok(
    !g1.master.gain.events.some(([, v]) => v === 0),
    "not cut at the exit",
  );
  run(10.3);
  const s = c.snapshot();
  assert.equal(s.phase, "stopped");
  near(s.entries[0].position, 10, "at its end");
  assert.ok(player.voices.every((v) => player.ended.includes(v)));
  // Play replays the finished entry, as after any stop.
  await c.playPause();
  near(voicesOf(player, "g1").at(-1).offset, 0, "from the start");
  assert.equal(c.entries.length, 1);
});

test("another pick after a finish starts the next piece at once as a new entry", async () => {
  const { c, player, run, at } = await setup(null, loopWorld());
  run(12);
  assert.equal(c.snapshot().phase, "stopped");
  c.choose(0, "carry");
  assert.equal(c.snapshot().phase, "playing");
  run(12.2);
  assert.deepEqual(ids(c), ["g1", "g1"]);
  const voices = voicesOf(player, "g1");
  assert.equal(voices.length, 2, "the finished one is not replayed");
  near(voices[1].start, 12.05, "straight away");
  const s = c.snapshot();
  near(s.entries[0].position, 10, "the finished entry stays played out");
  assert.deepEqual(
    s.entries.map((e) => e.state),
    ["past", "current"],
  );
  near(c.records()[1].at, 10, "the download puts it after the outro");
  // An alternative after a finish works the same way.
  const two = await setup(null, loopWorld());
  two.run(12);
  two.c.choose(0, "G=B");
  two.run(12.2);
  assert.deepEqual(ids(two.c), ["g1", "b1"]);
  assert.equal(at(), 12.2);
});

test("a finish stored in the log ends playback again when replayed", async () => {
  const { c, player, run } = await setup(
    null,
    finishWorld({ before: (c) => c.setDecisionMode("wait") }),
  );
  run(2);
  assert.equal(
    c.snapshot().entries[0].selected,
    null,
    "wait mode preselects nothing",
  );
  c.choose(0, "finish");
  run(11);
  assert.equal(c.snapshot().phase, "stopped");
  c.seek(0, 0);
  await c.playPause();
  run(23);
  assert.equal(c.snapshot().phase, "stopped");
  assert.deepEqual(ids(c), ["f1"]);
  assert.equal(voicesOf(player, "f1").length, 2);
  const last = c.records()[0].items.find((x) => x.kind === "segment");
  near(last.end - last.origin, 10, "the download plays the outro out");
});

test("only the playing entry shows as locked; earlier entries stay open for a new choice", async () => {
  const { c, run } = await setup();
  run(12);
  const [past, current] = c.snapshot().entries;
  assert.equal(past.locked, false);
  assert.equal(current.locked, false);
  run(26.2);
  assert.equal(c.snapshot().entries[1].locked, true, "past its commit point");
});

test("the whole log is one timeline: its position, entry starts and seeking by it", async () => {
  const { c, run } = await setup();
  const about = (a, b, msg) =>
    assert.ok(Math.abs(a - b) < 0.11, msg + ": " + a + " vs " + b);
  run(3.2);
  game(c, "G", "B");
  run(6);
  c.choose(1, "G=C");
  run(14);
  assert.deepEqual(ids(c), ["a1", "b1", "c1"]);
  // a1 hands over at 5 s, b1 at its exit (13 s); c1 would exit 8 s into itself.
  const whole = c.snapshot().timeline;
  about(whole.position, 13.95, "position on the log");
  about(whole.duration, 20.5, "ends at the last piece's exit");
  about(whole.marks[0], 5, "b1 starts");
  about(whole.marks[1], 13, "c1 starts");
  c.seekLog(6);
  run(14.3);
  const back = c.snapshot();
  assert.equal(back.current.index, 1);
  assert.ok(Math.abs(back.current.position - 1.2) < 0.2, "1 s into b1");
  assert.deepEqual(ids(c), ["a1", "b1", "c1"], "the log is kept");
  assert.ok(Math.abs(back.timeline.position - 6.2) < 0.2);
});

test("concurrent begin calls while activating only start once", async () => {
  let release;
  const player = new FakePlayer();
  player.activate = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const w = world();
  const c = new Conductor({
    player,
    ...w,
    events: [{ id: "START", name: "Play_Global_Music" }],
    clock: () => 0,
    random: () => 0,
  });
  const first = c.begin();
  const second = c.begin();
  release();
  await Promise.all([first, second]);
  assert.equal(c.phase, "playing");
  assert.equal(c.entries.length, 1);
  assert.equal(c.log.filter((e) => e.text.startsWith("Started:")).length, 1);
});

test("a Library handoff while a plain start is activating wins", async () => {
  const releases = [];
  const player = new FakePlayer();
  player.activate = () => new Promise((resolve) => releases.push(resolve));
  const c = new Conductor({
    player,
    ...world(),
    events: [{ id: "START", name: "Play_Global_Music" }],
    clock: () => 0,
    random: () => 0,
  });
  const plain = c.begin();
  const sync = { groups: { G: "A", I: "Low" }, parameters: {} };
  const handoff = c.begin({ ...c.libraryStart("a2", sync), sync, takes: { ta2: "0" } });
  for (const release of releases) release();
  await Promise.all([plain, handoff]);
  assert.equal(c.phase, "playing");
  assert.equal(c.log.filter((e) => e.text.startsWith("Started:")).length, 1);
  assert.deepEqual(ids(c), ["a2"]);
  assert.deepEqual(c.entries[0].record.takes, { ta2: "0" });
});

test("overlapping render calls keep busy set until the latest finishes", async () => {
  const { c, run } = await setup();
  run(2);
  const resolvers = [];
  class DeferredContext {
    startRendering() {
      return new Promise((resolve) => resolvers.push(resolve));
    }
  }
  const fakeBuffer = {
    getChannelData: () => new Float32Array(2),
  };
  const first = c.render({ Renderer: FakePlayer, Context: DeferredContext });
  const second = c.render({ Renderer: FakePlayer, Context: DeferredContext });
  while (resolvers.length < 2) await new Promise((r) => setImmediate(r));
  assert.equal(resolvers.length, 2);
  assert.ok(c.busy);
  resolvers[0](fakeBuffer);
  await first;
  assert.ok(c.busy, "busy stays set while second render is still running");
  resolvers[1](fakeBuffer);
  await second;
  assert.equal(c.busy, null);
});

test("saved music logs restore choices, audio records and replay from a selected entry", async () => {
  const { c, run } = await setup();
  run(12);
  c.choose(1, "G=B");
  run(37);
  const saved = c.saveLog();
  const restored = await setup();
  restored.c.loadLog(saved);
  assert.equal(restored.c.phase, "paused");
  assert.deepEqual(restored.c.records(), c.records());
  assert.equal(restored.c.saveLog(), saved);
  restored.c.seek(1, 5);
  await restored.c.playPause();
  restored.run(16);
  assert.equal(restored.c.entries[restored.c.index].segmentId, "b1");
  for (const invalid of ["{", saved.replace('"segmentId":"a1"', '"segmentId":"missing"')]) {
    const entries = restored.c.entries;
    assert.throws(() => restored.c.loadLog(invalid));
    assert.equal(restored.c.entries, entries);
    assert.equal(restored.c.phase, "playing");
  }
});

test("Library handoff starts at the displayed playlist variation and continues in order", async () => {
  const { c, run } = await setup();
  run(2);
  const sync = { groups: { G: "A", I: "Low" }, parameters: { level: 12 } };
  const route = c.libraryStart("a2", sync);
  assert.equal(route.event, "START");
  assert.equal(c.libraryStart("file:standalone", sync), null);
  assert.equal(c.libraryStart("cl", sync), null);
  await c.begin({ ...route, sync, takes: { ta2: "0" } });
  run(4);
  assert.deepEqual(ids(c), ["a2"]);
  assert.deepEqual(c.entries[0].record.sync, sync);
  assert.deepEqual(c.entries[0].record.takes, { ta2: "0" });
  run(24);
  assert.deepEqual(ids(c), ["a2", "a1"]);
  c.loadLog(c.saveLog());
  await c.playPause();
  run(46);
  assert.deepEqual(ids(c).slice(0, 2), ["a2", "a1"]);
});

test("Library handoff preserves a selected take and allows an authored transition", async () => {
  const { c, run } = await setup();
  const sync = { groups: { G: "R", I: "Low" }, parameters: {} };
  await c.begin({ ...c.libraryStart("r1", sync), sync, takes: { tr1: "1" } });
  run(2);
  assert.equal(c.entries[0].segmentId, "r1");
  assert.equal(c.entries[0].record.takes.tr1, "1");
  c.choose(0, "G=B");
  run(22);
  assert.ok(ids(c).includes("b1"));
});

test("Library handoff protects only the first controller cue when no stage matches", async () => {
  const { c, run } = await setup((w) => {
    const clips = w.segments.get("ch1").tracks[0].clips;
    clips.push({ ...clips.at(-1), fPlayAt: "1500" });
  });
  const sync = { groups: { G: "A", I: "High" }, parameters: {} };
  await c.begin({ ...c.libraryStart("a1", sync), sync, takes: {} });
  run(1);
  assert.deepEqual(ids(c), ["a1"]);
  assert.equal(c.sync.groups.G, "A");
  run(2);
  assert.equal(c.sync.groups.G, "B");
  run(6);
  assert.ok(ids(c).includes("b1"));
});

test("Library handoff starts the matching controller stage and follows later input", async () => {
  const { c, run } = await setup((w) => {
    const clip = w.segments.get("ch1").tracks[0].clips.at(-1);
    w.segments.get("cl").tracks[0].clips.push({ ...clip, eventID: "SET_A" });
    w.nodes.SET_A = { type: "CAkEvent", actions: ["s1"] };
  });
  const sync = { groups: { G: "A", I: "High" }, parameters: {} };
  await c.begin({ ...c.libraryStart("a1", sync), sync, takes: {} });
  run(1);
  assert.equal(c.lanes.find((l) => l.logic).target, "PL");
  assert.deepEqual(c.sync, sync);
  game(c, "I", "Low");
  run(2);
  game(c, "I", "High");
  run(8);
  assert.ok(ids(c).includes("b1"));
});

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
  c.stopLane("CTRL");
  assert.ok(!c.snapshot().parameters.some((p) => p.id === "intensity"));
  const file = JSON.parse(c.saveLog());
  c.loadLog(JSON.stringify(file));
  assert.deepEqual(c.entries[0].history, history);
  file.entries.forEach((e) => delete e.history);
  c.loadLog(JSON.stringify(file));
  assert.deepEqual(c.snapshot().entries[0].history, []);
});

test("transition history follows a deferred boundary and records cancellation", async () => {
  const { c, run, player } = await setup();
  run(1);
  const prepare = player.prepare.bind(player);
  player.prepare = (s, takes) => s.id === "b1" ? new Promise(() => {}) : prepare(s, takes);
  game(c, "G", "B");
  const line = c.entries[0].history.find((l) => l.when != null);
  const original = line.when;
  run(original + 0.5);
  assert.ok(line.when > original);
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
  const lane = c.music(), plan = lane.pending;
  assert.ok(plan);
  const position = c.at();
  await c.pause();
  await c.playPause();
  assert.deepEqual(c.at(), position);
  assert.equal(c.music(), lane);
  assert.equal(lane.pending, plan);
  assert.deepEqual(ids(c), ["a1"]);
  run(plan.boundary.at + 1);
  assert.deepEqual(ids(c), ["a1", "b1"]);
});

for (const viaFile of [false, true]) {
  test("controller timers, queued cues and transitions survive a " +
    (viaFile ? "saved-log" : "live") + " branch", async () => {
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
    await followed.c.seek(0, position);
    if (viaFile) await followed.c.playPause();
    const controller = (c) => c.lanes.find((l) => l.logic);
    const relative = (c, t) => t - c.entries[0].anchor;
    for (const w of [original, followed]) w.c.setParameter("fps", 600);
    near(relative(original.c, controller(original.c).pending.boundary.at),
      relative(followed.c, controller(followed.c).pending.boundary.at), "controller boundary");
    near(relative(original.c, original.c.delayed[0].due),
      relative(followed.c, followed.c.delayed[0].due), "delayed state change");
    const offset = followed.c.entries[0].anchor - original.c.entries[0].anchor;
    for (const at of [2.9, 3.4, 4.9, 5.3, 7]) {
      original.run(at);
      followed.run(at + offset);
      assert.deepEqual(followed.c.sync, original.c.sync);
      assert.deepEqual(ids(followed.c), ids(original.c));
      assert.equal(controller(followed.c).cur?.segment.id, controller(original.c).cur?.segment.id);
    }
  });
}

test("seeking inside a queued audible transition preserves the boundary and destination", async () => {
  const { c, run } = await setup();
  run(3.2);
  game(c, "G", "B");
  run(3.4);
  const e = c.entries[0], pos = c.at().seconds;
  const boundary = c.music().pending.boundary.at - e.anchor;
  const file = c.saveLog();
  run(8);
  c.loadLog(file);
  c.seek(0, pos);
  await c.playPause();
  near(c.music().pending.boundary.at - c.entries[0].anchor, boundary, "audible boundary");
  c.setParameter("fps", 1);
  run(11);
  assert.deepEqual(ids(c), ["a1", "b1"]);
});

// a2's entry cue at 4 s puts its start (5.05) long before a change from a1's
// exit (9.05) is committed (7.55), with an event cue on a2's first frame.
const lateNext = (w) => {
  w.segments.get("a2").markers.AkMusicMarkerWwise[0].fPosition = "4000";
  w.segments.get("a2").tracks[0].clips.push({ trackID: "0", sourceID: "0",
    eventID: "SET_H", fPlayAt: "0", fBeginTrimOffset: "0" });
  w.nodes.SET_H = { type: "CAkEvent", actions: ["sh"] };
  w.nodes.sh = setState("H", "Y");
};

test("a held-back next piece that a change replaces never starts late", async () => {
  const { c, run, player } = await setup(lateNext);
  run(3);
  game(c, "G", "C");
  run(12);
  assert.deepEqual(ids(c), ["a1", "c1"]);
  assert.equal(voicesOf(player, "a2").length, 0);
});

test("a held-back next piece fires no event cues", async () => {
  const { c, run } = await setup(lateNext);
  run(3);
  game(c, "G", "C");
  run(12);
  assert.equal(logged(c, /^Game event$/), false);
  assert.equal(c.sync.groups.H, "X");
});

test("a next piece's event cues still fire while only its audio loads", async () => {
  let release;
  class SlowPlayer extends FakePlayer {
    prepare(s, takes) {
      return s.id === "a2" ? new Promise((done) => (release = () => done(super.prepare(s, takes))))
        : super.prepare(s, takes);
    }
  }
  const { c, run, player } = await setup(lateNext, { player: new SlowPlayer() });
  run(5.5);
  assert.equal(c.sync.groups.H, "Y");
  release();
  await null;
  run(7);
  assert.equal(voicesOf(player, "a2").length, 1);
});

test("a stinger placed on a dropped next piece is dropped with it", async () => {
  const { c, run, player } = await setup((w) => {
    w.segments.get("a2").markers.AkMusicMarkerWwise.push({
      id: "1001", pMarkerName: "Accent", fPosition: "2000",
    });
    w.nodes.PA.pStingers = { CAkStinger: { TriggerID: "accent", SegmentID: "d1",
      SyncPlayAt: { label: "NextUserMarker" }, uCueFilterHash: cueHash("Accent"),
      numSegmentLookAhead: "1" } };
  });
  run(5);
  c.apply([{ kind: "trigger", id: "accent" }]);
  assert.equal(c.music().items.filter((i) => i.kind === "stinger").length, 1);
  game(c, "G", "B");
  run(12);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  assert.equal(voicesOf(player, "d1").length, 0);
});

test("a sounding stinger finishes when its host is dropped", async () => {
  const { c, run, player } = await setup((w) => {
    w.nodes.PA.pStingers = { CAkStinger: { TriggerID: "accent", SegmentID: "d1",
      SyncPlayAt: { label: "Immediate" }, numSegmentLookAhead: "0" } };
  });
  run(2);
  c.apply([{ kind: "trigger", id: "accent" }]);
  run(3);
  game(c, "G", "B");
  run(6);
  const [d1] = voicesOf(player, "d1");
  assert.ok(d1 && !player.ended.includes(d1));
});

test("seeking forward inside an entry skips the cues before the seek position", async () => {
  const { c, run, player } = await setup((w) => {
    w.segments.get("a1").tracks[0].clips.push({ trackID: "0", sourceID: "0",
      eventID: "ACCENT", fPlayAt: "6000", fBeginTrimOffset: "0" });
    w.nodes.ACCENT = { type: "CAkEvent", actions: ["tr"] };
    w.nodes.tr = action("CAkActionTrigger", { idExt: "accent" });
    w.nodes.PA.pStingers = { CAkStinger: { TriggerID: "accent", SegmentID: "d1",
      SyncPlayAt: { label: "Immediate" }, numSegmentLookAhead: "0" } };
  });
  run(3);
  c.seek(0, 8);
  run(3.2);
  assert.equal(voicesOf(player, "d1").length, 0);
  c.seek(0, 5);
  run(4.5);
  assert.equal(voicesOf(player, "d1").length, 1, "cues after the seek position still fire");
});

// A change through a transition piece, then another change while the
// transition piece plays: the first change's destination is dropped.
const bridged = (w) => {
  w.nodes.tr = { type: "CAkMusicSegment", AkMeterInfo: meter, parent: ["MUSIC"] };
  w.segments.set("tr", { ...w.segments.get("b1"), id: "tr", durationMs: 2000,
    markers: { AkMusicMarkerWwise: [{ id: EXIT, fPosition: "2000" }] } });
  const r = rule("PB", "NextBar");
  r.AllocTransObjectFlag = "1";
  r.AkMusicTransitionObject = { segmentID: "tr",
    fadeInParams: { transitionTime: "0", iFadeOffset: "0" },
    fadeOutParams: { transitionTime: "0", iFadeOffset: "0" },
    bPlayPreEntry: "1", bPlayPostExit: "1" };
  w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = r;
  w.nodes.MUSIC.pRules.AkMusicTransitionRule[1] = rule("PC", "Immediate");
};
async function rerouted() {
  const s = await setup(bridged);
  s.run(3);
  game(s.c, "G", "B");
  s.run(4);
  assert.equal(s.c.music().cur.kind, "bridge");
  game(s.c, "G", "C");
  s.run(6);
  assert.deepEqual(ids(s.c), ["a1", "c1"]);
  return s;
}
const savedItems = (file) => file.entries.flatMap((e) => (e.controller ?? [])
  .flatMap((p) => p.state.lanes.map((l) => [l, l.items]))).flatMap(([l, items]) =>
  items.map((i) => [i, new Set(l.items.map((x) => x.id))]));

test("a saved log names no dropped piece as what follows a transition piece", async () => {
  const { c } = await rerouted();
  const saved = c.saveLog();
  for (const [i, ids] of savedItems(JSON.parse(saved)))
    assert.ok(i.then == null || ids.has(i.then), "then " + i.then);
  c.loadLog(saved);
});

test("a log with a dangling follow-on piece still loads", async () => {
  const { c } = await rerouted();
  const file = JSON.parse(c.saveLog());
  const [[item]] = savedItems(file);
  item.then = 999999;
  c.loadLog(JSON.stringify(file));
  assert.equal(c.phase, "paused");
});

test("a change planned during a transition piece times its history line", async () => {
  const { c } = await rerouted();
  const lines = c.entries.flatMap((e) => e.history ?? []).filter((l) => "when" in l);
  assert.ok(lines.length >= 2);
  for (const l of lines) assert.ok(Number.isFinite(l.when), l.text + " at " + l.when);
  const file = JSON.parse(c.saveLog());
  c.loadLog(JSON.stringify(file));
  for (const l of file.entries[0].history) if ("when" in l) l.when = null;
  c.loadLog(JSON.stringify(file));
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
  near(c.music().lastExits.get("a1"), 9, "exit recorded");
});

test("an immediate change as the first piece is promoted leaves no dropped piece current", async () => {
  const { c } = await setup((w) => {
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[1] = rule("PC", "Immediate");
  });
  const lane = c.music();
  const first = lane.cur;
  assert.ok(first && first.start >= c.now, "promoted before it sounds");
  game(c, "G", "C");
  c.tick(c.now);
  assert.ok(!lane.items.includes(first), "the unheard piece is dropped");
  assert.notEqual(lane.cur, first, "and is no longer current");
  assert.equal(lane.cur?.segment.id, "c1");
  near(lane.lastExits.get("a1"), 0, "exit recorded where it stood");
});

test("a switch change while a change waits for audio plays the new take", async () => {
  const waiting = [];
  class SlowPlayer extends FakePlayer {
    prepare(s, takes) {
      const r = { segment: s, takes };
      return s.id === "b1" ? new Promise((done) => waiting.push(() => done(r))) : r;
    }
    schedule(prepared, ...rest) {
      return Object.assign(super.schedule(prepared, ...rest), { takes: prepared.takes });
    }
  }
  const { c, run, player } = await setup((w) => {
    w.nodes.tb1 = { SwitchParams: { uGroupID: "S", uDefaultSwitch: "s0", arSwitchAssoc: ["s0", "s1"] } };
  }, { player: new SlowPlayer() });
  run(4);
  game(c, "G", "B");
  run(4.5);
  game(c, "S", "s1");
  run(5.5);
  assert.ok(logged(c, /^Group S/));
  assert.equal(c.stats["waited for audio"], 1);
  for (const done of waiting) done();
  await null;
  run(9);
  const [b1] = voicesOf(player, "b1");
  assert.equal(b1?.takes.tb1, "1");
});

// START sets H to X five seconds in; these add a stinger four seconds in and
// stop or start the controller four seconds in.
const delayedTrigger = (w) => {
  w.nodes.START.actions.push("dt");
  w.nodes.dt = action("CAkActionTrigger", { idExt: "accent" }, "4000");
  w.nodes.PA.pStingers = { CAkStinger: { TriggerID: "accent", SegmentID: "d1",
    SyncPlayAt: { label: "Immediate" }, numSegmentLookAhead: "0" } };
};
const delayedLane = (kind) => (w) => {
  if (kind === "Play") w.nodes.START.actions = w.nodes.START.actions.filter((a) => a !== "p2");
  w.nodes.START.actions.push("dl");
  w.nodes.dl = action("CAkAction" + kind, { idExt: "CTRL" }, "4000");
};
const roots = (c) => c.lanes.map((l) => l.root);

test("seeking forward past what was heard applies delayed state changes due before it", async () => {
  const { c, run, player } = await setup();
  run(3);
  c.seek(0, 8);
  assert.equal(c.sync.groups.H, "X");
  run(3.2);
  assert.equal(c.sync.groups.H, "X");
  assert.equal(player.syncs.at(-1).groups.H, "X", "layers told");
  assert.equal(c.entries[0].changes?.at(-1).sync.groups.H, "X", "recorded");
});

test("seeking forward drops delayed stingers due before the seek position", async () => {
  const played = await setup(delayedTrigger);
  played.run(5);
  assert.equal(voicesOf(played.player, "d1").length, 1, "the delayed stinger plays");
  const { c, run, player } = await setup(delayedTrigger);
  run(3);
  c.seek(0, 8);
  run(3.2);
  assert.equal(voicesOf(player, "d1").length, 0);
  const later = await setup(delayedTrigger);
  later.run(1.5);
  later.c.seek(0, 1);
  later.run(4.5);
  assert.equal(voicesOf(later.player, "d1").length, 1, "one due after the seek position still plays");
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

// Each delayed effect that fires changes the checkpoint, so a seek inside the
// heard part restores one taken after it; a stinger then sounding resumes.
test("seeking forward inside the heard part keeps delayed changes as heard", async () => {
  const { c, run, player } = await setup(delayedTrigger);
  run(8);
  c.seek(0, 0.5);
  run(8.2);
  const heard = voicesOf(player, "d1").length;
  c.seek(0, 6);
  assert.equal(c.sync.groups.H, "X");
  run(8.5);
  assert.equal(c.sync.groups.H, "X");
  const resumed = voicesOf(player, "d1").slice(heard);
  assert.equal(resumed.length, 1);
  assert.ok(resumed[0].offset > 1, "the sounding stinger resumes part-way, not from its start");
});

test("stop clears natural finish state so picking afterwards restarts the entry", async () => {
  const { c, run } = await setup((w) => {
    w.segments.get("a1").durationMs = 15000;
    w.nodes.PA.pPlayList = { AkMusicRanSeqPlaylistItem: {
      SegmentID: "0", NumChildren: "1", eRSType: { label: "ContinuousSequence" },
      Loop: "0", pPlayList: { AkMusicRanSeqPlaylistItem: { SegmentID: "a1", NumChildren: "0", Loop: "1" } },
    } };
  });
  run(16);
  assert.equal(c.phase, "stopped");
  assert.equal(c.finishedAt, 0);
  c.stop();
  assert.equal(c.finishedAt, null);
  c.choose(0, "carry");
  assert.equal(c.entries.length, 1);
  assert.equal(c.phase, "stopped");
});

test("paused pick on an earlier entry updates sync, index and clears stale end metadata", async () => {
  const { c, run } = await setup();
  run(12);
  assert.equal(c.entries.length, 2);
  await c.pause();
  const entry0Sync = structuredClone(c.entries[0].record.sync);
  c.choose(0, "G=B");
  assert.equal(c.entries.length, 1);
  assert.equal(c.index, 0);
  assert.equal(c.entries[0].endPos, undefined);
  assert.equal(c.entries[0].after, undefined);
  assert.deepEqual(c.sync, entry0Sync);
});

test("music log validation rejects malformed pending sync, historyIndex, bridge and oversized cursor counts", async () => {
  const { c, run } = await setup();
  run(2);
  const base = JSON.parse(c.saveLog());
  const badCount = structuredClone(base);
  badCount.entries[0].record.cursor.count = 10001;
  assert.throws(() => c.loadLog(JSON.stringify(badCount)), /Invalid or incompatible/);

  const badHistory = structuredClone(base);
  const lane = badHistory.entries[0].controller[0].state.lanes[0];
  lane.pending = {
    sync: 123,
    historyIndex: "toString",
    boundary: 1,
    start: 1,
    items: [],
  };
  assert.throws(() => c.loadLog(JSON.stringify(badHistory)), /Invalid or incompatible/);
});

test("offline render skips cached live AudioBuffers with a different sampleRate", async () => {
  const { c, run, player } = await setup();
  run(2);
  let decoded = 0;
  player.buffers = new Map([["a1.wav", { sampleRate: 44100, duration: 10 }]]);
  class FakeRenderer extends Object {
    constructor() { super(); }
    async buffer(path) {
      decoded++;
      return { sampleRate: 48000, duration: 10, path };
    }
    async prepare(segment) {
      await this.buffer("a1.wav");
      return { segment };
    }
    schedule() {
      return { master: { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} } } };
    }
  }
  class FakeOfflineContext {
    async startRendering() {
      return { getChannelData: () => new Float32Array(4) };
    }
  }
  await c.render({ Renderer: FakeRenderer, Context: FakeOfflineContext, rate: 48000 });
  assert.equal(decoded, 1);
});
