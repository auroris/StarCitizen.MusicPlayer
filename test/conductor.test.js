import test from "node:test";
import assert from "node:assert/strict";
import { Conductor, cueHash, whenText } from "../public/conductor.js";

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
  segment("a1", 10000, {
    entry: 1000,
    exit: 9000,
    marks: [
      ["ToLower", 2500],
      ["ToHigher", 4000],
    ],
  });
  segment("a2", 20000, { entry: 500, exit: 19500 });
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
  playlist("PA", [["a1"], ["a2"]]);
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
    media: { m: { audio: "m.ogg" }, s: { silent: true } },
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

async function setup(tweak, { player = new FakePlayer(), ...options } = {}) {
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
  const run = (to) => {
    for (; t < to - 1e-9; t = Math.round((t + 0.1) * 10) / 10) c.tick(t);
    t = to;
    c.tick(t);
  };
  return { c, player, run, at: () => t, set: (x) => (t = x) };
}
const voicesOf = (player, id) => player.voices.filter((v) => v.id === id);
const near = (a, b, msg) =>
  assert.ok(Math.abs(a - b) < 1e-6, msg + ": " + a + " vs " + b);
const logged = (c, re) => c.log.some((e) => re.test(e.text));

test("playlist pieces chain with the next entry cue on the current exit cue", async () => {
  const { c, player, run } = await setup();
  assert.equal(c.snapshot().phase, "setup");
  await c.play();
  run(8);
  const [a1] = voicesOf(player, "a1"),
    [a2] = voicesOf(player, "a2");
  near(a1.start, 0.05, "first piece starts at once");
  assert.equal(a1.offset, 0);
  // a2's pre-entry (0.5 s) starts so that its entry lands on a1's exit (9 s in).
  near(a2.start + 0.5, a1.start + 9, "entry on exit");
  assert.equal(a2.offset, 0);
  run(9.2);
  const now = c.snapshot().now.find((n) => n.id === "MUSIC");
  assert.equal(now.segment.id, "a2");
  assert.equal(now.logic, false);
  assert.ok(c.snapshot().now.find((n) => n.id === "CTRL").logic);
  assert.equal(voicesOf(player, "cl").length, 0, "logic plays no audio");
});

test("a switch change waits for the next bar when the rule says so", async () => {
  const { c, player, run } = await setup();
  await c.play();
  run(3.2);
  c.setCondition("G", "B");
  const next = c.snapshot().now.find((n) => n.id === "MUSIC").next;
  assert.equal(next.sync, "at the next bar");
  near(next.in, 5.05 - 3.2, "two-second bars counted from the entry cue");
  run(5.3);
  const [b1] = voicesOf(player, "b1");
  near(b1.start, 5.05, "new piece starts on the bar");
  const [a1] = voicesOf(player, "a1");
  assert.ok(
    a1.master.gain.events.some(
      ([k, v, t]) => k === "set" && v === 0 && Math.abs(t - 5.05) < 1e-6,
    ),
  );
  assert.equal(c.snapshot().now.find((n) => n.id === "MUSIC").segment.id, "b1");
  assert.ok(logged(c, /Situation: Battle/));
});

test("an exit-cue change replaces the queued piece and keeps the post-exit", async () => {
  const { c, player, run } = await setup();
  await c.play();
  run(3.2);
  c.setCondition("G", "C");
  run(9.3);
  const [c1] = voicesOf(player, "c1"),
    [a1] = voicesOf(player, "a1");
  near(c1.start + 0.5, a1.start + 9, "entry on the exit cue");
  assert.equal(voicesOf(player, "a2").length, 0, "queued piece dropped");
  assert.ok(
    !a1.master.gain.events.some(([, v]) => v === 0),
    "post-exit plays out",
  );
});

test("a user-cue change waits for the named cue and skips others", async () => {
  const { c, player, run } = await setup();
  await c.play();
  run(1.5);
  c.setCondition("G", "D");
  assert.match(c.snapshot().now[0].next.sync, /To Higher/);
  run(4.3);
  near(
    voicesOf(player, "d1")[0].start,
    0.05 + 4,
    "lands on ToHigher, not ToLower",
  );
});

test("an event cue in the logic lane changes a state that moves the music", async () => {
  const { c, player, run } = await setup();
  await c.play();
  run(1.2);
  c.setCondition("I", "High");
  run(3);
  assert.equal(c.sync.groups.G, "A", "not before the controller's cue");
  run(3.3);
  assert.equal(c.sync.groups.G, "B");
  assert.equal(player.syncs.at(-1).groups.G, "B", "layers told");
  const texts = c.log.map((e) => e.kind + ": " + e.text);
  const i = texts.findIndex((x) => /^event: Set B/.test(x));
  assert.ok(i > 0, texts.join("\n"));
  assert.ok(texts.slice(i).some((x) => /^state: Situation → Battle/.test(x)));
  assert.ok(
    texts.slice(i).some((x) => /^transition: .* at the next bar/.test(x)),
  );
  run(5.3);
  assert.equal(voicesOf(player, "b1").length, 1);
});

test("delayed effects of an event happen later and show as coming up", async () => {
  const { c, run } = await setup();
  await c.play();
  run(1);
  assert.equal(c.sync.groups.H, undefined);
  const up = c.snapshot().upcoming.find((u) => /H|Group/.test(u.text));
  near(up.in, 4, "due five seconds after the start");
  run(5.1);
  assert.equal(c.sync.groups.H, "X");
  assert.ok(logged(c, /\(later\)/));
});

test("a decision shows ten seconds before a repeat and auto mode carries on", async () => {
  const { c, player, run } = await setup();
  await c.play();
  // a2 exits at 8.55 + 19.5 = 28.05; after it a1 would repeat.
  run(18);
  assert.equal(c.snapshot().decision, null);
  run(18.1);
  const d = c.snapshot().decision;
  near(d.in, 9.95, "countdown");
  assert.equal(d.waiting, false);
  assert.deepEqual(d.options[0], {
    ...d.options[0],
    id: "stay",
    current: true,
  });
  assert.ok(d.options.length > 1);
  assert.match(d.options.find((o) => o.id === "G=B").detail, /next bar/);
  assert.match(
    d.options.find((o) => o.id === "G=C").detail,
    /when this piece ends/,
  );
  run(28.3);
  assert.equal(c.snapshot().decision, null);
  assert.equal(voicesOf(player, "a1").length, 2, "repeated");
  assert.ok(logged(c, /No choice made/));
});

test("wait mode holds by repeating the piece until a choice releases it", async () => {
  const { c, player, run } = await setup();
  await c.play();
  run(20);
  c.setDecisionMode("wait");
  run(28.3);
  let d = c.snapshot().decision;
  assert.equal(d.waiting, true);
  assert.equal(d.in, null);
  assert.equal(c.snapshot().now[0].segment.id, "a2");
  run(50);
  assert.equal(c.snapshot().decision.waiting, true, "still holding");
  assert.equal(voicesOf(player, "a2").length, 3);
  assert.equal(voicesOf(player, "a1").length, 1);
  c.choose("G=B");
  assert.equal(c.snapshot().decision.chosen, "G=B");
  run(53);
  assert.equal(c.snapshot().now[0].segment.id, "b1");
  assert.equal(c.snapshot().decision, null);
});

test("choosing to stay while holding continues the playlist", async () => {
  const { c, player, run } = await setup();
  await c.play();
  c.setDecisionMode("wait");
  run(30);
  assert.equal(c.snapshot().decision.waiting, true);
  c.choose("stay");
  run(48);
  assert.equal(voicesOf(player, "a1").length, 2, "a1 follows the held a2");
  assert.equal(c.snapshot().decision, null);
});

test("stop ends every voice and play starts again from the listener's situation", async () => {
  const { c, player, run } = await setup();
  await c.play();
  run(3.2);
  c.setCondition("G", "B");
  run(6);
  c.stop();
  const s = c.snapshot();
  assert.equal(s.phase, "setup");
  assert.equal(s.now.length, 0);
  assert.ok(player.voices.every((v) => player.ended.includes(v)));
  assert.equal(s.conditions.find((x) => x.id === "G").value, "B");
  await c.play();
  run(7);
  assert.equal(c.snapshot().now.find((n) => n.id === "MUSIC").segment.id, "b1");
  assert.equal(c.log[0].text, "Started: Play Global Music");
});

test("a situation with nothing to play is silent and says so", async () => {
  const { c, player, run } = await setup();
  c.setCondition("G", "Z");
  await c.play();
  run(2);
  assert.equal(voicesOf(player, "a1").length, 0);
  assert.ok(logged(c, /nothing to play/));
  c.setCondition("G", "A");
  run(3);
  assert.equal(voicesOf(player, "a1").length, 1);
  c.setCondition("G", "Z");
  run(12);
  assert.ok(logged(c, /→ silence when this piece ends/));
  assert.equal(
    c.snapshot().now.find((n) => n.id === "MUSIC")?.segment ?? null,
    null,
  );
});

test("audio that fails to load plays silently and errors never stop the clock", async () => {
  const { c, player, run } = await setup(
    (w) => (w.segments.get("a2").broken = true),
  );
  await c.play();
  run(10);
  assert.ok(logged(c, /Could not load the audio/));
  assert.equal(c.snapshot().now[0].segment.id, "a2");
  player.gameSync = () => {
    throw Error("boom");
  };
  c.tick(10.1);
  c.setCondition("G", "B");
  assert.ok(logged(c, /Situation: Battle/));
  player.gameSync = () => {};
  run(30);
  assert.equal(c.snapshot().phase, "playing");
});

test("a rule with a fade and a transition piece plays the bridge between", async () => {
  const { c, player, run } = await setup((w) => {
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
    const r = rule("PB", "NextBar", { fadeOut: 1000, fadeIn: 500 });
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
  await c.play();
  run(3.2);
  c.setCondition("G", "B");
  run(8);
  const [a1] = voicesOf(player, "a1"),
    [tr] = voicesOf(player, "tr"),
    [b1] = voicesOf(player, "b1");
  near(tr.start, 5.05, "bridge on the bar");
  near(b1.start, 7.05, "new piece after the bridge");
  const last = a1.master.gain.events.at(-1);
  assert.deepEqual([last[0], last[1]], ["ramp", 0]);
  near(last[2], 6.05, "old piece fades over a second");
  assert.equal(b1.master.gain.events.find(([, , t]) => t === 7.05)[1], 0);
  assert.equal(c.snapshot().now[0].segment.id, "b1");
});

test("listener text names when a change is heard", () => {
  assert.equal(whenText("NextBar"), "at the next bar");
  assert.equal(
    whenText("NextUserMarker", "ToHigher"),
    "at the next To Higher cue",
  );
  assert.equal(whenText("Whatever"), "when this piece ends");
  assert.equal(cueHash("ToHigher"), "3107050359");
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
  await c.play();
  run(1);
  // The options from here lead to b1, c1 and d1; only one is asked for at once.
  assert.equal(player.requests.length, 1);
  await player.finish(player.requests[0]);
  run(1.2);
  assert.equal(player.requests.length, 2);
  await player.finish(player.requests[1]);
  run(1.4);
  await player.finish(player.requests[2]);
  run(2);
  assert.deepEqual([...player.requests].sort(), ["b1.wav", "c1.wav", "d1.wav"]);
  assert.deepEqual(
    [...c.warm.pinned.keys()].sort(),
    player.requests.slice().sort(),
  );
  // Choosing one plans exactly the piece that was decoded.
  c.setCondition("G", "B");
  assert.equal(c.stats["decoded ahead"], 1);
  run(4.2);
  assert.equal(c.snapshot().now.find((n) => n.id === "MUSIC").segment.id, "b1");
  assert.equal(player.requests.filter((r) => r === "b1.wav").length, 1);
  c.stop();
  assert.equal(c.warm.pinned.size, 0);
});

test("decoding ahead stays within its memory allowance", async () => {
  const player = new DecodingPlayer();
  const { c, run } = await setup(ownRecordings, { player, warmBytes: 5 * MB });
  await c.play();
  run(1);
  await player.finish(player.requests[0]);
  run(3);
  assert.equal(player.requests.length, 1, "only one 3.84 MB recording fits");
  assert.equal(c.warm.plans.size, 1);
  // The others still work; they load when chosen.
  const other = ["B", "C", "D"].find(
    (v) => !c.warm.plans.has("P" + v) && v !== "D",
  );
  c.setCondition("G", other);
  assert.equal(c.stats["decoded ahead"], undefined);
});

test("audio the music needs next is loaded before anything is decoded ahead", async () => {
  const player = new DecodingPlayer();
  player.held.set("a2", null);
  const { c, run } = await setup(ownRecordings, {
    player,
    warmBytes: 100 * MB,
  });
  await c.play();
  run(2);
  assert.equal(player.requests.length, 0, "a2 is still loading");
  player.held.get("a2")();
  await new Promise((resolve) => setImmediate(resolve));
  run(2.2);
  assert.equal(player.requests.length, 1);
});

test("nothing is decoded ahead unless an allowance is given", async () => {
  const player = new DecodingPlayer();
  const { c, run } = await setup(ownRecordings, { player });
  await c.play();
  run(3);
  assert.equal(player.requests.length, 0);
});
