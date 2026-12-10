import test from "node:test";
import assert from "node:assert/strict";
import { NONE } from "../../../src/audio/wwise.ts";
import { resolve } from "../../../src/music-logic/model.ts";
import {
  choices,
  completeSync,
  conditions,
  impliedSync,
  initialSync,
  logicOnly,
  setupBundles,
  startEvents,
  switchPath,
} from "../../../src/music-logic/advisor.ts";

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
    AkDecisionTree: { pNodes: { Node: { key: 0, pNodes: level(rows, 0) } } },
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
  SegmentID: 0,
  NumChildren: String(kids.length),
  eRSType: { label: "None" },
  Loop: 1,
  LoopMin: 0,
  LoopMax: 0,
  Weight: 50000,
  wAvoidRepeatCount: 0,
  bIsUsingWeight: 0,
  bIsShuffle: 0,
  ...fields,
  ...(kids.length && { pPlayList: { AkMusicRanSeqPlaylistItem: kids } }),
});
const seg = (SegmentID, Loop = 1, fields = {}) =>
  item({ SegmentID, Loop, ...fields });
const group = (label, kids, fields = {}) =>
  item({ eRSType: { label }, ...fields }, kids);
const playlist = (root) => ({
  type: "CAkMusicRanSeqCntr",
  pPlayList: [{ AkMusicRanSeqPlaylistItem: root }],
});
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
        [0, "P2"],
      ],
    ),
    P1: playlist(seg("s1")),
    P1b: playlist(seg("s1b")),
    P2: playlist(seg("s2")),
    P3: playlist(seg("s3")),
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
    progress: sw(["stage", "beat"], [["arrive", 0, "intro"], ["relays", 0, "intro"], ["relays", "two", "power"]]),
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
        [0, "P2"],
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
            { sourceID: "m1", eventID: 0, fPlayAt: 0 },
            { sourceID: 0, eventID: "SETAMB", fPlayAt: 0 },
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
      tracks: [{ clips: [{ sourceID: 0, eventID: "SETX", fPlayAt: 0 }] }],
    },
  ],
  [
    "loud",
    { id: "loud", tracks: [{ clips: [{ sourceID: "m2", eventID: 0 }] }] },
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

test("logic-only treats a recording missing from media as silent, as playback does", () => {
  const clip = (sourceID) => ({ sourceID, eventID: 0 });
  const own = new Map([
    ["filler", { id: "filler", tracks: [{ clips: [clip("gone"), { sourceID: 0, eventID: "SETX" }] }] }],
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
        [0, "PL_none"],
      ],
    ),
    PL_none: {
      ...playlist(group("ContinuousSequence", [seg("quiet"), seg("amb", 0)])),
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
      { sourceID: 1, fPlayAt: 0 },
      { sourceID: 0, eventID: "BUMP", fPlayAt: 0 },
    ] }] }],
    ["c2", { id: "c2", tracks: [{ clips: [
      { sourceID: 1, fPlayAt: 0 },
      { sourceID: 0, eventID: "SETDONE", fPlayAt: 0 },
    ] }] }],
  ]);
  const nodes = {
    START: { type: "CAkEvent", actions: ["playCtrl"] },
    playCtrl: { type: "CAkActionPlay", action: { idExt: "CTRL" } },
    BUMP: { type: "CAkEvent", actions: ["bumpParam"] },
    bumpParam: { type: "CAkActionSetGameParameter", action: {
      idExt: "P", base: 10, eValueMeaning: { label: "Offset" },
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

test("a slider-driven option sets only the inputs its own changes need, not unchanged ancestors'", () => {
  const nodes = tree();
  nodes.T = sw(["G0"], [["S1", "R"], ["S2", "P3"]]);
  link(nodes);
  const driven = { ...settings, parameters: { mode: 0 }, switchGroups: { G0: { parameter: "mode", points: [[0, "S1"], [10, "S2"]] } } };
  const sync = { groups: {}, parameters: {} };
  const byId = Object.fromEntries(choices("T", nodes, sync, driven).map((c) => [c.id, c]));
  assert.deepEqual(Object.keys(byId).sort(), ["G0=S2", "G1=A", "G1=B"]);
  assert.equal(byId["G1=B"].inputs, undefined, "G1 is not slider-driven: the plain group change");
  assert.deepEqual(byId["G0=S2"].inputs, { groups: {}, parameters: { mode: 10 } });
});

test("a cyclic switch branch can fall back to a playable sibling", () => {
  const nodes = {
    root: sw(["mode"], [["loop", "root"], ["play", "song"]]),
    song: { type: "CAkMusicSegment" },
  };
  const sync = completeSync("root", nodes, { groups: { mode: "loop" } });
  assert.equal(resolve("root", nodes, sync).target, "song");
});
