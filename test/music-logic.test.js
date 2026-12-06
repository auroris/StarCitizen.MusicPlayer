import test from "node:test";
import assert from "node:assert/strict";
import { parseObject } from "../extractor/bank.js";
import { NONE } from "../public/wwise.js";
import {
  applyEffects,
  choices,
  completeSync,
  conditions,
  createPlaylist,
  cues,
  eventCues,
  eventEffects,
  impliedSync,
  initialSync,
  logicOnly,
  resolve,
  setupBundles,
  startEvents,
  switchPath,
} from "../public/music-logic.js";

// A music switch container from rows of [key per group..., child].
function sw(groups, rows) {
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
      AkGameSync: groups.map((g) => {
        const [ulGroup, label = "Switch"] = [].concat(g);
        return { ulGroup, eGroupType: { label } };
      }),
    },
    AkDecisionTree: { pNodes: { Node: { key: "0", pNodes: level(rows, 0) } } },
    children: [...new Set(rows.map((r) => r.at(-1)))],
  };
}
// Gives every child a parent pointer, as the catalog does.
function link(nodes) {
  for (const [id, n] of Object.entries(nodes))
    for (const c of n.children ?? []) if (nodes[c]) nodes[c].parent = [id];
  return nodes;
}
const item = (fields, kids = []) => ({
  SegmentID: "0",
  NumChildren: String(kids.length),
  eRSType: { label: "None" },
  Loop: "1",
  LoopMin: "0",
  LoopMax: "0",
  Weight: "50000",
  wAvoidRepeatCount: "0",
  bIsUsingWeight: "0",
  bIsShuffle: "0",
  ...fields,
  ...(kids.length && { pPlayList: { AkMusicRanSeqPlaylistItem: kids } }),
});
const seg = (SegmentID, Loop = "1", fields = {}) =>
  item({ SegmentID, Loop, ...fields });
const group = (label, kids, fields = {}) =>
  item({ eRSType: { label }, ...fields }, kids);
const playlist = (root) => ({
  type: "CAkMusicRanSeqCntr",
  pPlayList: [{ AkMusicRanSeqPlaylistItem: root }],
});
const play = (root, n, random) => {
  const cursor = createPlaylist("P", { P: playlist(root) }, random);
  return Array.from({ length: n }, () => cursor.next());
};
const sequence =
  (...xs) =>
  (i = 0) =>
  () =>
    xs[i++ % xs.length];
const action = (type, action, props) => ({
  type,
  action,
  ...(props && {
    pProps: {
      AkPropBundle: Object.entries(props).map(([label, pValue]) => ({
        pID: { label },
        pValue: String(pValue),
      })),
    },
  }),
});

test("event effects follow nested events, add up their delays and stop at cycles", () => {
  const nodes = {
    E1: { type: "CAkEvent", actions: ["a1", "a2", "a3"] },
    E2: { type: "CAkEvent", actions: ["b1", "b2", "b3"] },
    a1: action(
      "CAkActionSetState",
      { idExt: "V", ulStateGroupID: "G", ulTargetStateID: "V" },
      { TransitionTime: 500 },
    ),
    a2: action("CAkActionPlayEvent", { idExt: "E2" }, { DelayTime: 1000 }),
    a3: action("CAkActionPlay", { idExt: "X" }),
    b1: action(
      "CAkActionSetSwitch",
      { idExt: "V2", ulSwitchGroupID: "G2", ulSwitchStateID: "V2" },
      { DelayTime: 500 },
    ),
    b2: action("CAkActionPlayEvent", { idExt: "E1" }),
    b3: action("CAkActionSetGameParameter", {
      idExt: "RT",
      eValueMeaning: { value: "1", label: "Independent" },
      base: "0.5",
    }),
  };
  assert.deepEqual(eventEffects("E1", nodes), [
    { delayMs: 0, kind: "group", id: "G", value: "V", transitionMs: 500 },
    { delayMs: 0, kind: "play", id: "X" },
    { delayMs: 1000, kind: "parameter", id: "RT", value: 0.5 },
    { delayMs: 1500, kind: "group", id: "G2", value: "V2" },
  ]);
});

test("event effects name stops, triggers, seeks and offset or reset parameters", () => {
  const nodes = {
    E: { type: "CAkEvent", actions: ["s", "t", "k", "o", "r", "missing"] },
    s: action("CAkActionStop", { idExt: "A" }),
    t: action("CAkActionTrigger", { idExt: "T" }),
    k: action("CAkActionSeek", { idExt: "A" }),
    o: action("CAkActionSetGameParameter", {
      idExt: "RT",
      eValueMeaning: { label: "Offset" },
      base: "2.0",
    }),
    r: action("CAkActionSetGameParameter", {
      idExt: "RT2",
      eValueMeaning: { label: "Default" },
      base: "0.0",
    }),
  };
  assert.deepEqual(eventEffects("E", nodes), [
    { delayMs: 0, kind: "stop", id: "A" },
    { delayMs: 0, kind: "trigger", id: "T" },
    { delayMs: 0, kind: "seek", id: "A" },
    { delayMs: 0, kind: "parameter", id: "RT", value: 2, offset: true },
    { delayMs: 0, kind: "parameter", id: "RT2", reset: true },
  ]);
  assert.deepEqual(eventEffects("nothing", nodes), []);
});

test("applying effects returns a new sync and leaves the old one alone", () => {
  const sync = { groups: { G: "A" }, parameters: { RT: 1, RT2: 5 }, extra: 1 };
  const next = applyEffects(
    sync,
    [
      { delayMs: 0, kind: "group", id: "G", value: "B" },
      { delayMs: 0, kind: "group", id: "H", value: "C" },
      { delayMs: 0, kind: "parameter", id: "RT", value: 2, offset: true },
      { delayMs: 0, kind: "parameter", id: "RT2", reset: true },
      { delayMs: 0, kind: "parameter", id: "RT3" },
      { delayMs: 0, kind: "play", id: "X" },
    ],
    { parameters: { RT2: 7 } },
  );
  assert.deepEqual(next, {
    groups: { G: "B", H: "C" },
    parameters: { RT: 3 },
    extra: 1,
  });
  assert.deepEqual(sync, {
    groups: { G: "A" },
    parameters: { RT: 1, RT2: 5 },
    extra: 1,
  });
  assert.deepEqual(applyEffects(undefined, []), { groups: {}, parameters: {} });
});

const tree = () =>
  link({
    T: sw(
      [["G0", "State"]],
      [
        ["S1", "R"],
        ["S2", "P3"],
      ],
    ),
    R: sw(
      ["G1"],
      [
        ["A", "P1"],
        ["B", "P1b"],
        ["0", "P2"],
      ],
    ),
    P1: playlist(seg("s1")),
    P1b: playlist(seg("s1b")),
    P2: playlist(seg("s2")),
    P3: playlist(seg("s3")),
  });

test("resolving prefers the exact switch value and falls back to the any branch", () => {
  const nodes = tree(),
    sync = (groups) => ({ groups, parameters: {} });
  assert.deepEqual(resolve("T", nodes, sync({ G0: "S1", G1: "A" })), {
    target: "P1",
    path: ["T", "R", "P1"],
    steps: [
      { container: "T", child: "R", values: [["G0", "S1"]] },
      { container: "R", child: "P1", values: [["G1", "A"]] },
    ],
  });
  assert.equal(resolve("R", nodes, sync({ G1: "Z" })).target, "P2");
  assert.deepEqual(resolve("R", nodes, sync({})).steps[0].values, [
    ["G1", "0"],
  ]);
  const dead = resolve("T", nodes, sync({}));
  assert.equal(dead.target, null);
  assert.deepEqual(dead.path, ["T"]);
  assert.deepEqual(resolve("P1", nodes, sync({})), {
    target: "P1",
    path: ["P1"],
    steps: [],
  });
});

test("resolving backs off to the any branch when the exact branch leads nowhere", () => {
  const nodes = {
    R: sw(
      ["G1", "G2"],
      [
        ["A", "X", "P1"],
        ["0", "0", "P2"],
      ],
    ),
    Q: sw(["G1"], [["A", "0"]]),
    P1: playlist(seg("s1")),
    P2: playlist(seg("s2")),
  };
  const r = resolve("R", nodes, { groups: { G1: "A", G2: "Y" } });
  assert.equal(r.target, "P2");
  assert.deepEqual(r.steps[0].values, [
    ["G1", "0"],
    ["G2", "0"],
  ]);
  assert.equal(
    resolve("R", nodes, { groups: { G1: "A", G2: "X" } }).target,
    "P1",
  );
  const silent = resolve("Q", nodes, { groups: { G1: "A" } });
  assert.equal(silent.target, null);
  assert.equal(silent.steps[0].child, "0");
});

test("resolving reads switch groups that follow a game parameter", () => {
  const nodes = tree(),
    settings = {
      switchGroups: {
        G1: {
          parameter: "RT",
          points: [
            [0, "B"],
            [50, "A"],
          ],
        },
      },
    };
  const at = (RT) =>
    resolve("R", nodes, { groups: {}, parameters: { RT } }, settings).target;
  assert.equal(at(60), "P1");
  assert.equal(at(10), "P1b");
});

test("continuous sequences play in authored order with item and group loops", () => {
  assert.deepEqual(
    play(
      group("ContinuousSequence", [seg("a"), seg("b", "2")], { Loop: "2" }),
      7,
    ),
    ["a", "b", "b", "a", "b", "b", null],
  );
  assert.deepEqual(
    play(group("ContinuousSequence", [seg("a"), seg("b", "0")]), 5),
    ["a", "b", "b", "b", "b"],
  );
});

test("step groups play one child per visit and remember where they were", () => {
  const steps = group("StepSequence", [seg("a"), seg("b")]);
  assert.deepEqual(
    play(group("ContinuousSequence", [steps, seg("x")], { Loop: "3" }), 7),
    ["a", "x", "b", "x", "a", "x", null],
  );
  const random = group("StepRandom", [seg("a"), seg("b"), seg("c")], {
    Loop: "3",
  });
  assert.deepEqual(play(random, 4, sequence(0.9, 0.1, 0.5)()), [
    "c",
    "a",
    "b",
    null,
  ]);
});

test("random groups avoid repeats, shuffle whole rounds and honour weights", () => {
  const avoid = group("StepRandom", [seg("a"), seg("b"), seg("c")], {
    Loop: "2",
    wAvoidRepeatCount: "1",
  });
  assert.deepEqual(
    play(avoid, 3, () => 0),
    ["a", "b", null],
  );
  const shuffle = group("ContinuousRandom", [seg("a"), seg("b"), seg("c")], {
    Loop: "2",
    bIsShuffle: "1",
  });
  const out = play(shuffle, 7, sequence(0.99, 0.5, 0.3, 0.2)());
  assert.equal(out[6], null);
  assert.deepEqual(out.slice(0, 3).sort(), ["a", "b", "c"]);
  assert.deepEqual(out.slice(3, 6).sort(), ["a", "b", "c"]);
  const kids = [
    seg("a", "1", { Weight: "10000" }),
    seg("b", "1", { Weight: "30000" }),
  ];
  assert.deepEqual(
    play(group("StepRandom", kids, { bIsUsingWeight: "1" }), 1, () => 0.3),
    ["b"],
  );
  assert.deepEqual(
    play(group("StepRandom", kids), 1, () => 0.3),
    ["a"],
  );
});

test("loop counts vary by their range and the same random source repeats a playlist", () => {
  const varied = seg("a", "1", { LoopMin: "0", LoopMax: "2" });
  assert.deepEqual(
    play(varied, 4, () => 0.99),
    ["a", "a", "a", null],
  );
  assert.deepEqual(
    play(varied, 2, () => 0),
    ["a", null],
  );
  const root = group(
    "ContinuousRandom",
    [seg("a"), group("StepRandom", [seg("b"), seg("c")]), seg("d")],
    { Loop: "0", wAvoidRepeatCount: "1" },
  );
  const seeded = () => {
    let s = 7;
    return () => (s = (s * 16807) % 2147483647) / 2147483647;
  };
  assert.deepEqual(play(root, 30, seeded()), play(root, 30, seeded()));
});

test("playlists made only of empty groups end instead of looping forever", () => {
  const empty = group("ContinuousSequence", [], { Loop: "0" });
  assert.deepEqual(
    play(group("ContinuousSequence", [empty], { Loop: "0" }), 2),
    [null, null],
  );
  assert.deepEqual(
    play(group("StepSequence", [empty, seg("a")], { Loop: "2" }), 3),
    ["a", "a", null],
  );
  assert.equal(createPlaylist("missing", {}).next(), null);
});

test("wAvoidRepeatCount above 9 is honoured across large playlists", () => {
  const kids = Array.from({ length: 12 }, (_, i) => seg("s" + i));
  const root = group("StepRandom", kids, {
    Loop: "0",
    wAvoidRepeatCount: "11",
    bIsShuffle: "0",
  });
  // Deterministic PRNG cycling across 12 items; with avoid=11, every window
  // of 12 consecutive picks must contain all 12 distinct segments.
  let s = 1;
  const rng = () => ((s = (s * 48271) % 2147483647) - 1) / 2147483646;
  const played = play(root, 24, rng);
  assert.equal(new Set(played.slice(0, 12)).size, 12);
  assert.equal(new Set(played.slice(12, 24)).size, 12);
});

const settings = {
  names: {
    G0: "MUS_SC_Game_Mode",
    S1: "MUS_SC_Game_Mode_Free",
    S2: "MUS_SC_Game_Mode_Story",
    G1: "MUS_SC_Combat_Intensity",
    A: "MUS_Combat_2",
    B: "MUS_Combat_1",
  },
};

test("conditions list the consulted groups top-down once each, with named options", () => {
  const nodes = tree();
  nodes.R2 = sw(["G1"], [["A", "P1"]]);
  const sync = { groups: { G0: "S1" }, parameters: {} };
  assert.deepEqual(conditions(["T", "R2"], nodes, sync, settings), [
    {
      id: "G0",
      name: "Game Mode",
      kind: "State",
      value: "S1",
      valueName: "Free",
      options: [
        { id: "S1", name: "Free" },
        { id: "S2", name: "Story" },
      ],
      depth: 0,
      container: "T",
      relevant: true,
    },
    {
      id: "G1",
      name: "Combat Intensity",
      kind: "Switch",
      value: "",
      valueName: "",
      options: [
        { id: "B", name: "Combat 1" },
        { id: "A", name: "Combat 2" },
      ],
      depth: 1,
      container: "R",
      relevant: true,
    },
  ]);
  assert.equal(conditions("R", nodes, sync, {})[0].name, "Group G1");
  assert.equal(conditions("R", nodes, sync, {})[0].options[0].name, "Value A");
});

test("choices offer each value that changes what plays, most local first", () => {
  const nodes = tree(),
    sync = { groups: { G0: "S1" }, parameters: {} };
  assert.deepEqual(
    choices("T", nodes, sync, settings).map((c) => [c.id, c.target, c.depth]),
    [
      ["G1=B", "P1b", 1],
      ["G1=A", "P1", 1],
      ["G0=S2", "P3", 0],
    ],
  );
  const first = choices("T", nodes, sync, settings)[0];
  assert.equal(first.groupName, "Combat Intensity");
  assert.equal(first.label, "Combat 1");
  assert.deepEqual(first.changes, [["G1", "B"]]);
  assert.deepEqual(
    choices("T", nodes, sync, settings, { audible: (t) => t !== "P1b" }).map(
      (c) => c.id,
    ),
    ["G1=A", "G0=S2"],
  );
});

test("choices into unset deeper switches carry the extra values they need", () => {
  const nodes = link({
    T: sw(
      ["G0"],
      [
        ["S1", "P1"],
        ["S2", "R3"],
      ],
    ),
    R3: sw(["G3"], [["C", "P4"]]),
    P1: playlist(seg("s1")),
    P4: playlist(seg("s4")),
  });
  const sync = { groups: { G0: "S1" }, parameters: {} };
  const [choice] = choices("T", nodes, sync, settings);
  assert.equal(choice.target, "P4");
  assert.deepEqual(choice.changes, [
    ["G0", "S2"],
    ["G3", "C"],
  ]);
  const filled = completeSync("T", nodes, { groups: { G0: "S2" } });
  assert.equal(resolve("T", nodes, filled).target, "P4");
  assert.deepEqual(completeSync("T", nodes, sync), sync);
});

test("local choices keep the mission subtree and use its authored companion state", () => {
  const nodes = link({
    root: sw(["mission"], [["tsg", "progress"], ["other", "outside"]]),
    progress: sw(["stage", "beat"], [["arrive", "0", "intro"], ["relays", "0", "intro"], ["relays", "two", "power"]]),
    intro: playlist(seg("s1")), power: playlist(seg("s2")), outside: playlist(seg("s3")),
    event: { type: "CAkEvent", actions: ["stageAction", "beatAction"] },
    stageAction: action("CAkActionSetState", { ulStateGroupID: "stage", ulTargetStateID: "relays" }),
    beatAction: action("CAkActionSetState", { ulStateGroupID: "beat", ulTargetStateID: "two" }),
  });
  const bundles = setupBundles([{ id: "event", name: "MUS_Set_TSGProgress_2_PowerRelays" }], nodes);
  const sync = { groups: { mission: "tsg", stage: "arrive" } };
  const result = choices("root", nodes, sync, { names: { mission: "MUS_PU_Nyx_Missions" } }, { bundles, local: true });
  assert.deepEqual(result.map(c => c.target), ["power"]);
  assert.deepEqual(result[0].changes, [["stage", "relays"], ["beat", "two"]]);
});

test("implied sync changes only what the path to a node needs", () => {
  const nodes = tree(),
    empty = { groups: {}, parameters: {} };
  assert.deepEqual(switchPath("P1", nodes), ["T", "R", "P1"]);
  const toP1 = impliedSync("P1", nodes, empty);
  assert.deepEqual(toP1.groups, { G0: "S1", G1: "A" });
  assert.deepEqual(empty, { groups: {}, parameters: {} });
  // A fallback row leaves a harmless value alone but moves one that diverts.
  const keep = impliedSync("P2", nodes, { groups: { G1: "Z" } });
  assert.deepEqual(keep.groups, { G1: "Z", G0: "S1" });
  const moved = impliedSync("P2", nodes, { groups: { G0: "S1", G1: "A" } });
  assert.equal(resolve("T", nodes, moved).target, "P2");
  assert.equal(moved.groups.G0, "S1");
  const state = link({
    T: sw(
      [["G", "State"]],
      [
        [NONE, "P1"],
        ["0", "P2"],
      ],
    ),
    P1: playlist(seg("a")),
    P2: playlist(seg("b")),
  });
  assert.equal(
    resolve("T", state, impliedSync("P2", state, { groups: {} })).target,
    "P2",
  );
});

const segments = new Map([
  [
    "quiet",
    {
      id: "quiet",
      durationMs: 30000,
      tracks: [
        {
          clips: [
            { sourceID: "m1", eventID: "0", fPlayAt: "0.0" },
            { sourceID: "0", eventID: "SETAMB", fPlayAt: "-0.0" },
          ],
        },
      ],
    },
  ],
  [
    "amb",
    {
      id: "amb",
      durationMs: 30000,
      tracks: [{ clips: [{ sourceID: "0", eventID: "SETX", fPlayAt: "0.0" }] }],
    },
  ],
  [
    "loud",
    { id: "loud", tracks: [{ clips: [{ sourceID: "m2", eventID: "0" }] }] },
  ],
]);
const media = { m1: { silent: true }, m2: {} };

test("logic-only containers hold nothing but silent filler and event cues", () => {
  const nodes = {
    C: { type: "CAkMusicRanSeqCntr", children: ["quiet", "amb"] },
    D: { type: "CAkMusicRanSeqCntr", children: ["quiet", "loud"] },
    E: { type: "CAkMusicSwitchCntr", children: [] },
    quiet: { type: "CAkMusicSegment" },
    amb: { type: "CAkMusicSegment" },
    loud: { type: "CAkMusicSegment" },
  };
  assert.equal(logicOnly("C", nodes, segments, media), true);
  assert.equal(logicOnly("D", nodes, segments, media), false);
  assert.equal(logicOnly("E", nodes, segments, media), false);
  assert.equal(logicOnly("quiet", nodes, segments, media), true);
});

test("logic-only treats a recording missing from media as silent, like the conductor", () => {
  const clip = (sourceID) => ({ sourceID, eventID: "0" });
  const own = new Map([
    ["filler", { id: "filler", tracks: [{ clips: [clip("gone"), { sourceID: "0", eventID: "SETX" }] }] }],
    ["mixed", { id: "mixed", tracks: [{ clips: [clip("gone")] }, { clips: [clip("m2")] }] }],
  ]);
  const nodes = {
    C: { type: "CAkMusicRanSeqCntr", children: ["filler"] },
    M: { type: "CAkMusicRanSeqCntr", children: ["mixed"] },
    filler: { type: "CAkMusicSegment" },
    mixed: { type: "CAkMusicSegment" },
  };
  assert.equal(logicOnly("C", nodes, own, media), true);
  assert.equal(logicOnly("M", nodes, own, media), false);
});

test("segment cues come out in milliseconds, sorted", () => {
  const segment = {
    durationMs: 11000,
    markers: {
      AkMusicMarkerWwise: [
        { id: "1539036744", fPosition: "10500.0", pMarkerName: "" },
        { id: "77", fPosition: "5500.0", pMarkerName: "ToHigher" },
        { id: "43573010", fPosition: "0.0", pMarkerName: "" },
        { id: "78", fPosition: "2000.0", pMarkerName: "ToHigher" },
      ],
    },
    tracks: [
      {
        clips: [
          { sourceID: "0", eventID: "E2", fPlayAt: "5000.0" },
          { sourceID: "m", eventID: "0", fPlayAt: "0.0" },
          { sourceID: "0", eventID: "E1", fPlayAt: "-0.0" },
        ],
      },
    ],
  };
  assert.deepEqual(eventCues(segment), [
    { atMs: 0, eventId: "E1" },
    { atMs: 5000, eventId: "E2" },
  ]);
  assert.deepEqual(cues(segment), {
    entry: 0,
    exit: 10500,
    custom: [
      { id: "78", name: "ToHigher", atMs: 2000 },
      { id: "77", name: "ToHigher", atMs: 5500 },
    ],
  });
  assert.deepEqual(cues({ durationMs: 4000 }), {
    entry: 0,
    exit: 4000,
    custom: [],
  });
});

const game = () =>
  link({
    START: { type: "CAkEvent", actions: ["p1", "p2", "set", "later"] },
    p1: action("CAkActionPlay", { idExt: "CTRL" }),
    p2: action("CAkActionPlay", { idExt: "MUSIC" }),
    set: action("CAkActionSetState", {
      ulStateGroupID: "GA",
      ulTargetStateID: "VA",
    }),
    later: action(
      "CAkActionSetSwitch",
      { ulSwitchGroupID: "GB", ulSwitchStateID: "VB" },
      { DelayTime: 2000 },
    ),
    SETAMB: { type: "CAkEvent", actions: ["amb1"] },
    amb1: action("CAkActionSetState", {
      ulStateGroupID: "GC",
      ulTargetStateID: "Amb",
    }),
    SETX: { type: "CAkEvent", actions: ["x1"] },
    x1: action("CAkActionSetState", {
      ulStateGroupID: "GX",
      ulTargetStateID: "X1",
    }),
    CTRL: sw(
      [["GC", "State"]],
      [
        ["Amb", "PL_amb"],
        ["0", "PL_none"],
      ],
    ),
    PL_none: {
      ...playlist(group("ContinuousSequence", [seg("quiet"), seg("amb", "0")])),
      children: ["quiet", "amb"],
    },
    PL_amb: { ...playlist(seg("amb")), children: ["amb"] },
    MUSIC: sw(["GA"], [["VA", "PL_music"]]),
    PL_music: { ...playlist(seg("loud")), children: ["loud"] },
    quiet: { type: "CAkMusicSegment" },
    amb: { type: "CAkMusicSegment" },
    loud: { type: "CAkMusicSegment" },
  });

test("the initial sync includes what the silent controller's opening cues set", () => {
  const nodes = game();
  assert.deepEqual(initialSync("START", nodes, segments, media, {}), {
    groups: { GA: "VA", GC: "Amb", GX: "X1" },
    parameters: {},
  });
});

test("initialSync converges on parameter-driven switches without double-applying offset parameters", () => {
  const segs = new Map([
    ["c1", { id: "c1", tracks: [{ clips: [
      { sourceID: "1", fPlayAt: "0" },
      { sourceID: "0", eventID: "BUMP", fPlayAt: "0" },
    ] }] }],
    ["c2", { id: "c2", tracks: [{ clips: [
      { sourceID: "1", fPlayAt: "0" },
      { sourceID: "0", eventID: "SETDONE", fPlayAt: "0" },
    ] }] }],
  ]);
  const nodes = {
    START: { type: "CAkEvent", actions: ["playCtrl"] },
    playCtrl: { type: "CAkActionPlay", action: { idExt: "CTRL" } },
    BUMP: { type: "CAkEvent", actions: ["bumpParam"] },
    bumpParam: { type: "CAkActionSetGameParameter", action: {
      idExt: "P", base: "10", eValueMeaning: { label: "Offset" },
    } },
    SETDONE: { type: "CAkEvent", actions: ["setDone"] },
    setDone: { type: "CAkActionSetState", action: { ulStateGroupID: "GDONE", ulTargetStateID: "YES" } },
    CTRL: sw(["GPARAM"], [["LOW", "c1"], ["HIGH", "c2"]]),
    c1: { type: "CAkMusicSegment" },
    c2: { type: "CAkMusicSegment" },
  };
  const settings = {
    parameters: { P: 0 },
    switchGroups: { GPARAM: { parameter: "P", points: [[0, "LOW"], [10, "HIGH"]] } },
  };
  assert.deepEqual(initialSync("START", nodes, segs, media, settings), {
    groups: { GDONE: "YES" },
    parameters: { P: 10 },
  });
});

test("start events are the named events that play a music switch container", () => {
  const nodes = game();
  nodes.GLOBAL = { type: "CAkEvent", actions: ["p1"] };
  const events = [
    { id: "START", name: "Play_Other" },
    { id: "SETAMB", name: "Set_Only" },
    { id: "GLOBAL", name: "Play_Global_Music" },
  ];
  assert.deepEqual(startEvents(events, nodes), [
    { id: "GLOBAL", name: "Play_Global_Music" },
    { id: "START", name: "Play_Other" },
  ]);
});

test("game parameter actions read their value, value meaning and fade curve", () => {
  const [id, n] = parseObject(
    3,
    Buffer.from(
      "8da1f4310213d6f2baf300013be8030000000400010000803f000000000000000000",
      "hex",
    ),
    "bank",
  );
  assert.equal(id, "838115725");
  assert.equal(n.type, "CAkActionSetGameParameter");
  assert.deepEqual(n.action, {
    idExt: "4089115350",
    eFadeCurve: { value: "4", label: "Linear" },
    bBypassTransition: "0",
    eValueMeaning: { value: "1", label: "Independent" },
    base: "1.0",
    min: "0.0",
    max: "0.0",
  });
  assert.deepEqual(
    eventEffects("E", { E: { type: "CAkEvent", actions: ["a"] }, a: n }),
    [
      {
        delayMs: 0,
        kind: "parameter",
        id: "4089115350",
        value: 1,
        transitionMs: 1000,
      },
    ],
  );
});
