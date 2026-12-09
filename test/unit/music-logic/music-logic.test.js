import test from "node:test";
import assert from "node:assert/strict";
import { parseObject } from "../../../extractor/bank.ts";
import {
  applyEffects,
  createPlaylist,
  cues,
  eventCues,
  eventEffects,
  hasAudio,
  resolve,
  switchTracks,
  takeClips,
  takeOf,
} from "../../../src/music-logic/model.ts";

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
  NumChildren: kids.length,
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
        pValue,
      })),
    },
  }),
});

test("a switch leaf with audioNodeId zero plays silence even when the wildcard has music", () => {
  const nodes = { 10: sw([11], [[12, 0], [0, 13]]), 13: { type: "CAkMusicSegment" } };
  const silent = resolve(10, nodes, { groups: { 11: 12 } });
  assert.equal(silent.target, null);
  assert.equal(silent.steps[0].child, 0);
  assert.equal(resolve(10, nodes, { groups: { 11: 0 } }).target, 13);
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
      eValueMeaning: { value: 1, label: "Independent" },
      base: 0.5,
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
      base: 2,
    }),
    r: action("CAkActionSetGameParameter", {
      idExt: "RT2",
      eValueMeaning: { label: "Default" },
      base: 0,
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
        [0, "P2"],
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
    ["G1", 0],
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
        [0, 0, "P2"],
      ],
    ),
    Q: sw(["G1"], [["A", 0]]),
    P1: playlist(seg("s1")),
    P2: playlist(seg("s2")),
  };
  const r = resolve("R", nodes, { groups: { G1: "A", G2: "Y" } });
  assert.equal(r.target, "P2");
  assert.deepEqual(r.steps[0].values, [
    ["G1", 0],
    ["G2", 0],
  ]);
  assert.equal(
    resolve("R", nodes, { groups: { G1: "A", G2: "X" } }).target,
    "P1",
  );
  const silent = resolve("Q", nodes, { groups: { G1: "A" } });
  assert.equal(silent.target, null);
  assert.equal(silent.steps[0].child, 0);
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
      group("ContinuousSequence", [seg("a"), seg("b", 2)], { Loop: 2 }),
      7,
    ),
    ["a", "b", "b", "a", "b", "b", null],
  );
  assert.deepEqual(
    play(group("ContinuousSequence", [seg("a"), seg("b", 0)]), 5),
    ["a", "b", "b", "b", "b"],
  );
});

test("step groups play one child per visit and remember where they were", () => {
  const steps = group("StepSequence", [seg("a"), seg("b")]);
  assert.deepEqual(
    play(group("ContinuousSequence", [steps, seg("x")], { Loop: 3 }), 7),
    ["a", "x", "b", "x", "a", "x", null],
  );
  const random = group("StepRandom", [seg("a"), seg("b"), seg("c")], {
    Loop: 3,
  });
  assert.deepEqual(play(random, 4, sequence(0.9, 0.1, 0.5)()), [
    "c",
    "a",
    "b",
    null,
  ]);
});

test("what a playlist has reached is handed on to the next time it is played", () => {
  const P = (root) => ({ P: playlist(root) });
  // A Step group plays one child per visit of the playlist.
  const steps = P(group("StepSequence", [seg("a"), seg("b"), seg("c")]));
  let reached;
  const visits = [];
  for (let k = 0; k < 4; k++) {
    const cursor = createPlaylist("P", steps, () => 0, undefined, undefined, reached);
    visits.push([cursor.next(), cursor.next()]);
    reached = cursor.states();
  }
  assert.deepEqual(visits, [["a", null], ["b", null], ["c", null], ["a", null]]);
  assert.deepEqual(reached, { "": { index: 1 } });
  assert.deepEqual(createPlaylist("P", steps).states(), {}, "nothing reached, nothing kept");
  // A nested group is named by its place; a group back at its start keeps nothing.
  const nested = P(group("ContinuousSequence", [seg("x"), group("StepSequence", [seg("a"), seg("b")])], { Loop: 0 }));
  const cursor = createPlaylist("P", nested);
  assert.deepEqual([cursor.next(), cursor.next()], ["x", "a"]);
  assert.deepEqual(cursor.states(), { 1: { index: 1 } });
  assert.deepEqual([cursor.next(), cursor.next()], ["x", "b"]);
  assert.deepEqual(cursor.states(), {});
  // Avoid-repeat history and what is left of a shuffle.
  const avoid = P(group("StepRandom", [seg("a"), seg("b"), seg("c")], { wAvoidRepeatCount: 1 }));
  const first = createPlaylist("P", avoid, () => 0);
  assert.equal(first.next(), "a");
  assert.deepEqual(first.states(), { "": { history: [0] } });
  assert.equal(createPlaylist("P", avoid, () => 0, undefined, undefined, first.states()).next(), "b", "not a again");
  assert.equal(createPlaylist("P", avoid, () => 0).next(), "a");
  const shuffle = P(group("StepRandom", [seg("a"), seg("b"), seg("c")], { bIsShuffle: 1 }));
  const round = [];
  reached = undefined;
  for (let k = 0; k < 3; k++) {
    const c = createPlaylist("P", shuffle, () => 0, undefined, undefined, reached);
    round.push(c.next());
    reached = c.states();
  }
  assert.deepEqual(round, ["a", "b", "c"], "one round across three visits");
  assert.deepEqual(reached, {}, "the round over: the next one starts whole");
  // A plain random group has nothing to remember.
  const plain = createPlaylist("P", P(group("StepRandom", [seg("a"), seg("b")])), () => 0.9);
  plain.next();
  assert.deepEqual(plain.states(), {});
});

test("a nested group not played on a visit keeps what it had reached", () => {
  const nested = { P: playlist(group("StepSequence", [group("StepSequence", [seg("x1"), seg("x2")]), seg("y")])) };
  let reached;
  const visits = [];
  for (let k = 0; k < 4; k++) {
    const cursor = createPlaylist("P", nested, () => 0, undefined, undefined, reached);
    visits.push(cursor.next());
    reached = cursor.states();
    if (k === 1) assert.deepEqual(reached, { 0: { index: 1 } }, "the inner group's place outlives a visit to y");
  }
  assert.deepEqual(visits, ["x1", "y", "x2", "y"]);
});

test("random groups avoid repeats, shuffle whole rounds and honour weights", () => {
  const avoid = group("StepRandom", [seg("a"), seg("b"), seg("c")], {
    Loop: 2,
    wAvoidRepeatCount: 1,
  });
  assert.deepEqual(
    play(avoid, 3, () => 0),
    ["a", "b", null],
  );
  const shuffle = group("ContinuousRandom", [seg("a"), seg("b"), seg("c")], {
    Loop: 2,
    bIsShuffle: 1,
  });
  const out = play(shuffle, 7, sequence(0.99, 0.5, 0.3, 0.2)());
  assert.equal(out[6], null);
  assert.deepEqual(out.slice(0, 3).sort(), ["a", "b", "c"]);
  assert.deepEqual(out.slice(3, 6).sort(), ["a", "b", "c"]);
  const kids = [
    seg("a", 1, { Weight: 10000 }),
    seg("b", 1, { Weight: 30000 }),
  ];
  assert.deepEqual(
    play(group("StepRandom", kids, { bIsUsingWeight: 1 }), 1, () => 0.3),
    ["b"],
  );
  assert.deepEqual(
    play(group("StepRandom", kids), 1, () => 0.3),
    ["a"],
  );
});

test("loop counts vary by their range and the same random source repeats a playlist", () => {
  const varied = seg("a", 1, { LoopMin: 0, LoopMax: 2 });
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
    { Loop: 0, wAvoidRepeatCount: 1 },
  );
  const seeded = () => {
    let s = 7;
    return () => (s = (s * 16807) % 2147483647) / 2147483647;
  };
  assert.deepEqual(play(root, 30, seeded()), play(root, 30, seeded()));
});

test("playlists made only of empty groups end instead of looping forever", () => {
  const empty = group("ContinuousSequence", [], { Loop: 0 });
  assert.deepEqual(
    play(group("ContinuousSequence", [empty], { Loop: 0 }), 2),
    [null, null],
  );
  assert.deepEqual(
    play(group("StepSequence", [empty, seg("a")], { Loop: 2 }), 3),
    ["a", "a", null],
  );
  assert.equal(createPlaylist("missing", {}).next(), null);
});

test("wAvoidRepeatCount above 9 is honoured across large playlists", () => {
  const kids = Array.from({ length: 12 }, (_, i) => seg("s" + i));
  const root = group("StepRandom", kids, {
    Loop: 0,
    wAvoidRepeatCount: 11,
    bIsShuffle: 0,
  });
  // Deterministic PRNG cycling across 12 items; with avoid=11, every window
  // of 12 consecutive picks must contain all 12 distinct segments.
  let s = 1;
  const rng = () => ((s = (s * 48271) % 2147483647) - 1) / 2147483646;
  const played = play(root, 24, rng);
  assert.equal(new Set(played.slice(0, 12)).size, 12);
  assert.equal(new Set(played.slice(12, 24)).size, 12);
});

test("segment cues come out in milliseconds, sorted", () => {
  const segment = {
    durationMs: 11000,
    markers: {
      AkMusicMarkerWwise: [
        { id: 1539036744, fPosition: 10500, pMarkerName: "" },
        { id: 77, fPosition: 5500, pMarkerName: "ToHigher" },
        { id: 43573010, fPosition: 0, pMarkerName: "" },
        { id: 78, fPosition: 2000, pMarkerName: "ToHigher" },
      ],
    },
    tracks: [
      {
        clips: [
          { sourceID: 0, eventID: "E2", fPlayAt: 5000 },
          { sourceID: "m", eventID: 0, fPlayAt: 0 },
          { sourceID: 0, eventID: "E1", fPlayAt: 0 },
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
      { id: 78, name: "ToHigher", atMs: 2000 },
      { id: 77, name: "ToHigher", atMs: 5500 },
    ],
  });
  assert.deepEqual(cues({ durationMs: 4000 }), {
    entry: 0,
    exit: 4000,
    custom: [],
  });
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
  assert.equal(id, 838115725);
  assert.equal(n.type, "CAkActionSetGameParameter");
  assert.deepEqual(n.action, {
    idExt: 4089115350,
    eFadeCurve: { value: 4, label: "Linear" },
    bBypassTransition: 0,
    eValueMeaning: { value: 1, label: "Independent" },
    base: 1,
    min: 0,
    max: 0,
  });
  assert.deepEqual(
    eventEffects("E", { E: { type: "CAkEvent", actions: ["a"] }, a: n }),
    [
      {
        delayMs: 0,
        kind: "parameter",
        id: 4089115350,
        value: 1,
        transitionMs: 1000,
        curve: "Linear",
      },
    ],
  );
});

test("stop actions read their fade time and curve", () => {
  // A Stop_E_O with a 1 s TransitionTime; the byte after the properties
  // carries the curve (Linear), then the stop flags and no exceptions.
  const [, n] = parseObject(3, Buffer.from("2624cc0e030142cb3e0200013be8030000000406" + 0, "hex"), "bank");
  assert.equal(n.type, "CAkActionStop");
  assert.deepEqual(n.action, { idExt: 37669698, eFadeCurve: { value: 4, label: "Linear" } });
  assert.deepEqual(eventEffects("E", { E: { type: "CAkEvent", actions: ["a"] }, a: n }), [
    { delayMs: 0, kind: "stop", id: 37669698, transitionMs: 1000, curve: "Linear" },
  ]);
});

test("a segment's switch tracks, and which of a track's sub-tracks have audio", () => {
  const clip = (trackID, sourceID, o = {}) => ({ trackID, sourceID, ...o });
  const track = { id: "t1", clips: [clip(0, "m"), clip(0, 0, { eventID: "E" }), clip(1, "gone"), clip(2, "x", { audio: "own.ogg" }), clip(1, "m2")] };
  const segment = { id: "s", tracks: [track, { id: "t2", clips: [clip(0, "m")] }] };
  const media = { m: { audio: "m.ogg" }, m2: { audio: "m2.ogg" } };
  assert.deepEqual(switchTracks(segment, { t2: { SwitchParams: {} } }), ["t2"]);
  assert.deepEqual(switchTracks(segment, {}), []);
  assert.deepEqual(switchTracks(undefined, {}), []);
  assert.equal(takeOf(track, { t1: 1 }), 1);
  assert.equal(takeOf(track, {}), 0, "its first clip's when none is named");
  assert.deepEqual(takeClips(track, 0, media).map((c) => [c.index, c.path]), [[0, "m.ogg"]], "a cue has no audio");
  assert.deepEqual(takeClips(track, 1, media).map((c) => [c.index, c.path]), [[4, "m2.ogg"]], "nor a clip whose media is missing");
  assert.deepEqual(takeClips(track, 2, media).map((c) => c.path), ["own.ogg"], "a clip may name its own audio");
  assert.equal(hasAudio(track, 1, media), true);
  assert.equal(hasAudio(track, -1, media), false, "-1 is silence");
  assert.equal(hasAudio(undefined, 0, media), false);
});
