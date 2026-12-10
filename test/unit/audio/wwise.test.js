import { PROPERTIES, cutoffHz, filterUse, filterValue, interpolate, offsetSum, propertyCurves, propertyName, propertyRanges, propertyUse, propertyValue, randomOffsets, withParameterGlides, writePoints } from "../../../src/audio/wwise.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { Player } from "../../../src/audio/engine.ts";
import { parseObject, parseSettings } from "../../../extractor/bank.ts";
import {
  Fader,
  NONE,
  curveDb,
  envelope,
  evaluate,
  followSwitches,
  groupValue,
  meterOf,
  parameterValue,
  shape,
  syncChange,
  syncControls,
  syncDb,
  meterUnit,
  syncTime,
} from "../../../src/audio/wwise.ts";
import { Catalog, RATE } from "../../../src/music-logic/engine/catalog.ts";

test("distance from center uses the player default until explicitly set", () => {
  const settings = {
    names: { 42: "SC_Music_DistanceFromCenter", 43: "Other" },
    parameters: { 42: 0, 43: 0.5 },
  };
  const sync = { parameters: {} };
  assert.equal(parameterValue(42, sync, settings), 1);
  sync.parameters[42] = 0;
  assert.equal(parameterValue(42, sync, settings), 0);
  delete sync.parameters[42];
  assert.equal(parameterValue(42, sync, settings), 1);
  assert.equal(parameterValue(43, sync, settings), 0.5);
});

const point = (From, To, label = "Linear") => ({
  From: From,
  To: To,
  Interp: { label },
});
const near = (actual, expected, margin = 1e-6) =>
  assert.ok(
    Math.abs(actual - expected) <= margin,
    actual + " is not within " + margin + " of " + expected,
  );
const bytes = (...parts) =>
  Buffer.concat(
    parts.map(([kind, value]) => {
      const b = Buffer.alloc({ u8: 1, u16: 2, u32: 4, f32: 4 }[kind]);
      b[
        { u8: "writeUInt8", u16: "writeUInt16LE", u32: "writeUInt32LE" }[
          kind
        ] ?? "writeFloatLE"
      ](value);
      return b;
    }),
  );

test("curve shapes start and end on their points and bend the right way", () => {
  for (const name of [
    "Log3",
    "Sine",
    "Log1",
    "InvSCurve",
    "Linear",
    "SCurve",
    "Exp1",
    "SineRecip",
    "Exp3",
  ]) {
    near(shape(name, 0), 0);
    near(shape(name, 1), 1);
  }
  assert.ok(shape("Log3", 0.5) > shape("Sine", 0.5));
  assert.ok(shape("Sine", 0.5) > shape("Log1", 0.5));
  assert.ok(shape("Log1", 0.5) > 0.5);
  assert.ok(shape("Exp1", 0.5) < 0.5);
  assert.ok(shape("SineRecip", 0.5) < shape("Exp1", 0.5));
  assert.ok(shape("Exp3", 0.5) < shape("SineRecip", 0.5));
  near(shape("SCurve", 0.5), 0.5);
  near(shape("InvSCurve", 0.5), 0.5);
  assert.ok(shape("SCurve", 0.25) < 0.25 && shape("InvSCurve", 0.25) > 0.25);
});

test("a graph holds its end values, steps on Constant and scales dB curves from gain - 1", () => {
  const points = [point(0, 0, "Constant"), point(800, 0), point(1800, -0.5)];
  assert.equal(evaluate(points, -5), 0);
  assert.equal(evaluate(points, 400), 0);
  near(evaluate(points, 1300), -0.25);
  assert.equal(evaluate(points, 9000), -0.5);
  const curve = {
    eScaling: { label: "dB" },
    pRTPCMgr: { AkRTPCGraphPoint: points },
  };
  near(curveDb(curve, 1800), 20 * Math.log10(0.5));
  assert.equal(curveDb(curve, 0), 0);
  curve.pRTPCMgr.AkRTPCGraphPoint = [point(0, -1), point(1, -1)];
  assert.equal(curveDb(curve, 0.5), -96.3);
});

test("clip Volume automation is a linear offset from full level, not decibels", () => {
  // Real catalog points span -1 (silence) to 0 (unchanged); -0.5 is half gain.
  const volume = {
    eAutoType: { label: "Volume" },
    pArrayGraphPoints: {
      AkRTPCGraphPoint: [
        point(0, -1),
        point(10, 0, "Constant"),
        point(20, -0.5),
      ],
    },
  };
  // Points [seconds, gain, jump], as writePoints takes them.
  assert.deepEqual(envelope(volume), [
    [0, 0, true],
    [10, 1, false],
    [20, 0.5, true],
  ]);
  // Entering the clip 5 s in starts halfway up the first ramp.
  assert.deepEqual(envelope(volume, 5).slice(0, 2), [
    [0, 0.5, true],
    [5, 1, false],
  ]);
  const fade = {
    eAutoType: { label: "FadeIn" },
    pArrayGraphPoints: {
      AkRTPCGraphPoint: [point(0, 0, "Sine"), point(2, 1, "Constant")],
    },
  };
  const steps = envelope(fade, 0, 4);
  assert.equal(steps.length, 5);
  near(steps[2][1], Math.sin(Math.PI / 4));
  assert.deepEqual(steps.at(-1), [2, 1, false]);
});

const state = (id, db) => ({
  ulStateID: id,
  "AkPropBundle<float,unsigned short>": {
    pProps: { AkPropBundle: { pID: { label: "Volume" }, pValue: db } },
  },
});
const nodes = {
  root: {
    AkMeterInfo: {
      fTempo: 120,
      uTimeSigNumBeatsBar: 4,
      uTimeSigBeatValue: 4,
      fGridPeriod: 4000,
      fGridOffset: 0,
      bMeterInfoFlag: 1,
    },
  },
  segment: {
    parent: ["root"],
    AkMeterInfo: { fTempo: 90, bMeterInfoFlag: 0 },
  },
  layer: {
    parent: ["segment"],
    pStateChunks: {
      AkStateGroupChunk: {
        ulStateGroupID: "intensity",
        eStateSyncType: { label: "NextBar" },
        pStates: { AkState: [state("calm", -108), state("fight", -6)] },
      },
    },
    pRTPCMgr: [
      {
        RTPC: {
          RTPCID: "danger",
          rtpcType: { label: "GameParameter" },
          ParamID: { label: "Volume" },
          eScaling: { label: "dB" },
          pRTPCMgr: { AkRTPCGraphPoint: [point(0, -1), point(100, 0)] },
        },
      },
    ],
  },
  chooser: {
    SwitchParams: {
      uGroupID: "health",
      uDefaultSwitch: 0,
      arSwitchAssoc: ["low", "high"],
    },
  },
};
const settings = {
  parameters: { danger: 100, hp: 1 },
  stateGroups: {
    intensity: { transitionMs: 5000, transitions: [["calm", "fight", 2500]] },
  },
  switchGroups: {
    health: {
      parameter: "hp",
      points: [
        [0, "low"],
        [0.5, "high"],
      ],
    },
  },
  names: { intensity: "Combat", calm: "Calm", fight: "Fight", hp: "Health" },
};

test("states and game parameters add to an object's gain only while they apply", () => {
  assert.equal(syncDb("layer", nodes, {}, settings), 0);
  assert.equal(
    syncDb("layer", nodes, { groups: { intensity: "calm" } }, settings),
    -108,
  );
  near(
    syncDb(
      "layer",
      nodes,
      { groups: { intensity: "fight" }, parameters: { danger: 50 } },
      settings,
    ),
    -6 + 20 * Math.log10(0.5),
  );
});

test("a state change waits for the group's sync point and uses its transition time", () => {
  const calm = { groups: { intensity: "calm" } },
    fight = { groups: { intensity: "fight" } };
  assert.deepEqual(syncChange("layer", nodes, calm, fight, settings), {
    db: -6,
    wait: "NextBar",
    seconds: 2.5,
  });
  assert.equal(syncChange("layer", nodes, fight, {}, settings).seconds, 5);
  assert.equal(syncChange("layer", nodes, calm, calm, settings), null);
  const nudged = syncChange(
    "layer",
    nodes,
    {},
    { parameters: { danger: 50 } },
    settings,
  );
  assert.equal(nudged.wait, "Immediate");
  assert.equal(nudged.seconds, 0.05);
});

test("a filter value adds what an object is set to, its states and its parameter curves", () => {
  const prop = (label, pValue) => ({ pID: { label }, pValue: pValue });
  const filtered = {
    t: {
      pProps: [{ AkPropBundle: [prop("Volume", -6), prop("LPF", 40)] }, { AkPropBundle: prop("HPF", null) }],
      pStateChunks: { AkStateGroupChunk: { ulStateGroupID: "G", pStates: { AkState: { ulStateID: "muffled", "AkPropBundle<float,unsigned short>": { pProps: { AkPropBundle: [prop("Volume", -3), prop("LPF", 14)] } } } } } },
      pRTPCMgr: { RTPC: [
        { RTPCID: "P", rtpcType: { label: "GameParameter" }, ParamID: { label: "LPF" }, pRTPCMgr: { AkRTPCGraphPoint: [{ From: 0, To: 0, Interp: { label: "Linear" } }, { From: 10, To: 20, Interp: { label: "Constant" } }] } },
        { RTPCID: "P", rtpcType: { label: "GameParameter" }, ParamID: { label: "Volume" }, pRTPCMgr: { AkRTPCGraphPoint: [{ From: 0, To: -1, Interp: { label: "Constant" } }] } },
      ] },
    },
    plain: { pProps: { AkPropBundle: prop("Volume", -6) } },
  };
  const value = (sync, name = "LPF", id = "t") => filterValue(id, filtered, sync, {}, name);
  assert.equal(value({}), 40);
  assert.equal(value({ groups: { G: "muffled" }, parameters: { P: 5 } }), 40 + 14 + 10);
  assert.equal(value({ groups: { G: "other" } }), 40);
  // What an object is set to: a Randomizer's range is a separate, per-play
  // contribution (randomOffsets), not part of it.
  assert.equal(value({}, "HPF"), 0, "a ranged property without a value is none");
  assert.equal(value({}, "LPF", "plain"), 0);
  assert.equal(value({}, "LPF", "missing"), 0);
  assert.deepEqual(filterUse("t", filtered, "LPF"), { set: true, moves: true });
  assert.deepEqual(filterUse("t", filtered, "HPF"), { set: false, moves: false });
  assert.deepEqual(filterUse("plain", filtered, "LPF"), { set: false, moves: false });
});

test("a Randomizer's range is read apart from the value, by property id, and drawn per play", () => {
  // As the catalog has it: the value in one bundle, the range in another.
  const nodes = {
    t: { pProps: [{ AkPropBundle: { pID: { value: 3, label: "HPF" }, pValue: 40 } }, { AkPropBundle: { pID: { value: 3, label: "HPF" }, min: -20, max: 10 } }] },
    // Ranges only, one labelled by an older index's numbering (2 "Pitch"), and both volume names.
    only: { pProps: { AkPropBundle: [
      { pID: { value: 2, label: "Pitch" }, min: -10, max: 15 },
      { pID: { value: 0, label: "Volume" }, min: -8, max: 0 },
      { pID: { value: 5, label: "MakeUpGain" }, min: -2, max: 2 },
    ] } },
    plain: { pProps: { AkPropBundle: { pID: { value: 2, label: "LPF" }, pValue: 5 } } },
  };
  assert.deepEqual(propertyRanges("t", nodes, "HPF"), [{ min: -20, max: 10 }]);
  assert.equal(propertyValue("t", nodes, "HPF"), 40, "the value is what it is set to, the range none of it");
  assert.deepEqual(propertyRanges("only", nodes, "LPF"), [{ min: -10, max: 15 }], "known by its id");
  assert.deepEqual(filterUse("t", nodes, "HPF"), { set: true, moves: false, random: true });
  assert.deepEqual(filterUse("only", nodes, "LPF"), { set: false, moves: false, random: true }, "only randomised, it still has the property");
  assert.deepEqual(filterUse("plain", nodes, "LPF"), { set: true, moves: false });
  // Uniform between min and max; each range a draw of its own, keyed.
  const keys = [];
  const offsets = randomOffsets(["only", "t", "plain", "missing"], nodes, (key) => (keys.push(key), 0.25));
  assert.deepEqual(offsets, { only: { volume: -6 + -1, LPF: -3.75 }, t: { HPF: -12.5 } });
  assert.deepEqual(keys, ["only|volume|0", "only|volume|1", "only|LPF|0", "t|HPF|0"]);
  assert.equal(offsetSum(offsets, ["only", "t", "plain"], "volume"), -7);
  assert.equal(offsetSum(offsets, ["t", "missing"], "HPF"), -12.5);
  assert.equal(offsetSum(undefined, ["t"], "HPF"), 0);
});

test("a curve's and a state's property is known by its id, whatever an older index labelled it", () => {
  // The game's own numbering (bank version 154): 0 Volume, 1 Pitch, 2 LPF,
  // 3 HPF. An index made before the extractor knew it labels a curve's or a
  // state's 2 "Pitch" and 3 "LPF"; one made since labels them LPF and HPF.
  const curve = (value, label, to) => ({
    RTPCID: "pressure", rtpcType: { label: "GameParameter" }, ParamID: { value, label },
    pRTPCMgr: { AkRTPCGraphPoint: [{ From: 0, To: to, Interp: { label: "Linear" } }, { From: 1, To: 0, Interp: { label: "Constant" } }] },
  });
  const state = (value, label, pValue) => ({ ulStateID: "muffled", "AkPropBundle<float,unsigned short>": { pProps: { AkPropBundle: { pID: { value, label }, pValue: pValue } } } });
  const node = (labels) => ({
    pProps: { AkPropBundle: { pID: { value: 2, label: "LPF" }, pValue: 5 } },
    pStateChunks: { AkStateGroupChunk: [
      { ulStateGroupID: "G", pStates: { AkState: state(2, labels[0], 20) } },
      { ulStateGroupID: "H", pStates: { AkState: state(3, labels[1], 14) } },
    ] },
    pRTPCMgr: { RTPC: [curve(2, labels[0], 39), curve(3, labels[1], 13), curve(1, labels[2], 1200)] },
  });
  const nodes = { old: node(["Pitch", "LPF", "LFE"]), made: node(["LPF", "HPF", "Pitch"]) };
  const vacuum = { groups: { G: "muffled", H: "muffled" }, parameters: { pressure: 0 } };
  for (const id of ["old", "made"]) {
    assert.equal(filterValue(id, nodes, vacuum, {}, "LPF"), 5 + 20 + 39, id + ": its own, the state's and the curve's low-pass");
    assert.equal(filterValue(id, nodes, vacuum, {}, "HPF"), 14 + 13, id + ": the state's and the curve's high-pass");
    assert.equal(filterValue(id, nodes, { parameters: { pressure: 1 } }, {}, "LPF"), 5);
    assert.deepEqual(filterUse(id, nodes, "HPF"), { set: false, moves: true });
    assert.equal(propertyValue(id, nodes, "Pitch", { sync: vacuum }), 1200, id + ": id 1 is the pitch");
  }
  assert.equal(propertyName({ value: 5, label: "BusVolume" }), "MakeUpGain");
  assert.equal(propertyName({ value: 7, label: "MakeUpGain" }), "", "an id that is not followed is no property here, whatever its label");
  assert.equal(propertyName({ label: "LPF" }), "LPF", "with no id stored, the label stands");
});

test("any property is read by name: own setting, state offsets and parameter curves", () => {
  const prop = (label, pValue) => ({ pID: { label }, pValue: pValue });
  const curve = (label, To, eScaling = "None") => ({
    RTPCID: "P", rtpcType: { label: "GameParameter" }, ParamID: { label }, eScaling: { label: eScaling },
    pRTPCMgr: { AkRTPCGraphPoint: [{ From: 0, To: 0, Interp: { label: "Linear" } }, { From: 10, To: To, Interp: { label: "Linear" } }] },
  });
  const state = (ulStateID, ...props) => ({ ulStateID, "AkPropBundle<float,unsigned short>": { pProps: { AkPropBundle: props } } });
  const nodes = {
    o: {
      pProps: { AkPropBundle: [prop("Pitch", 100), prop("Volume", -2), prop("MakeUpGain", 1)] },
      pStateChunks: { AkStateGroupChunk: [
        { ulStateGroupID: "G", pStates: { AkState: [state("up", prop("Pitch", 50)), state("loud", prop("Volume", 3))] } },
        { ulStateGroupID: "H", pStates: { AkState: state("down", prop("Pitch", -20)) } },
      ] },
      pRTPCMgr: { RTPC: [curve("Pitch", 40), curve("Volume", -0.5, "dB"), { ...curve("Pitch", 99), rtpcType: { label: "Modulator" } }] },
    },
  };
  const sync = { groups: { G: "up", H: "down" }, parameters: { P: 5 } };
  // A property never named before (pitch, in cents) reads like any other.
  assert.equal(propertyValue("o", nodes, "Pitch", { sync }), 100 + 50 - 20 + 20);
  assert.equal(propertyValue("o", nodes, ["Pitch"], { sync, parts: ["own"] }), 100);
  assert.equal(propertyValue("o", nodes, "Pitch", { sync, parts: ["states"] }), 30);
  assert.equal(propertyValue("o", nodes, "Pitch", { sync, parts: ["parameters"] }), 20, "only game-parameter curves");
  assert.equal(propertyValue("o", nodes, "Pitch", { parts: ["states"] }), 0, "no state set: none of the offsets");
  // Several names add up, and a dB-scaled curve converts its gain - 1.
  near(propertyValue("o", nodes, PROPERTIES.volume, { sync: { groups: { G: "loud" }, parameters: { P: 10 } } }), -2 + 1 + 3 + 20 * Math.log10(0.5));
  assert.equal(propertyValue("missing", nodes, "Pitch", { sync }), 0);
  assert.deepEqual(propertyCurves(nodes.o, "Pitch").map((c) => c.pRTPCMgr.AkRTPCGraphPoint[1].To), [40]);
  assert.deepEqual(propertyUse("o", nodes, "Pitch"), { set: true, moves: true });
  assert.deepEqual(propertyUse("o", nodes, "LPF"), { set: false, moves: false });
  // The volume and filter functions are this read for their names.
  assert.equal(filterValue("o", nodes, sync, {}, "Pitch"), propertyValue("o", nodes, "Pitch", { sync, settings: {} }));
  assert.deepEqual(filterUse("o", nodes, "Pitch"), propertyUse("o", nodes, "Pitch"));
  assert.equal(syncDb("o", nodes, { groups: { G: "loud" } }, {}), 3);
});

test("interpolate goes shape(curve, u) of the way, rising or falling alike", () => {
  for (const curve of ["Linear", "Sine", "Log3", "Exp1", "SCurve"])
    for (const u of [0, 0.25, 0.5, 1]) {
      assert.equal(interpolate(2, 6, curve, u), 2 + (6 - 2) * shape(curve, u));
      assert.equal(interpolate(6, 2, curve, u), 6 + (2 - 6) * shape(curve, u), "a falling curve is not mirrored");
    }
  assert.equal(interpolate(0, 10, "Anything", 0.3, () => 0.5), 5, "with a shape of the caller's");
});

test("writePoints sets jumps and ramps to the rest, after cancelling from a time if asked", () => {
  const events = [];
  const param = {
    cancelScheduledValues: (t) => events.push(["cancel", t]),
    setValueAtTime: (v, t) => events.push(["set", v, t]),
    linearRampToValueAtTime: (v, t) => events.push(["ramp", v, t]),
  };
  writePoints(param, [[1, 0, true], [2, 1, false], [2, 0.5, true], [3, 0]]);
  assert.deepEqual(events, [["set", 0, 1], ["ramp", 1, 2], ["set", 0.5, 2], ["ramp", 0, 3]]);
  events.length = 0;
  writePoints(param, [[4, 1, true]], 4);
  assert.deepEqual(events, [["cancel", 4], ["set", 1, 4]]);
});

test("a parameter that only moves a filter is one of a segment's controls", () => {
  const curve = (RTPCID, label, points) => ({
    RTPCID, rtpcType: { label: "GameParameter" }, ParamID: { label },
    pRTPCMgr: { AkRTPCGraphPoint: points.map(([From, To]) => ({ From: From, To: To, Interp: { label: "Linear" } })) },
  });
  const tree = {
    seg: { parent: ["list"] },
    list: { pRTPCMgr: { RTPC: curve("muffle", "LPF", [[0, 32], [10, 0]]) } },
    track: { pRTPCMgr: { RTPC: [curve("thin", "HPF", [[0, 0], [5, 40]]), curve("ignored", "Pitch", [[0, 0], [1, 50]])] } },
  };
  const { parameters } = syncControls({ id: "seg", tracks: [{ id: "track" }] }, tree, { parameters: { muffle: 10 } });
  assert.deepEqual(parameters.map((p) => [p.id, p.min, p.max, p.initial]), [["thin", 0, 5, 0], ["muffle", 0, 10, 10]]);
});

test("filter values map onto cutoff frequencies by Wwise's curve: a line to 30, then 9 % a step", () => {
  // Audiokinetic's table, to the hertz.
  const table = [[0, 20000], [10, 15667], [20, 11333], [30, 7000], [40, 2957], [50, 1249], [60, 528], [70, 223], [80, 94], [90, 40], [100, 17]];
  for (const [value, hz] of table) {
    assert.ok(Math.abs(cutoffHz("LPF", value) - hz) < 1, "LPF " + value);
    assert.ok(Math.abs(cutoffHz("HPF", 100 - value) - hz) < 1, "HPF " + (100 - value) + ": the mirror image");
  }
  assert.equal(cutoffHz("LPF", -30), 20000, "less than none is none");
  assert.equal(cutoffHz("LPF", 250), cutoffHz("LPF", 100));
  assert.equal(cutoffHz("HPF", -5), cutoffHz("HPF", 0));
  assert.equal(cutoffHz("HPF", 100), 20000);
  for (let x = 1; x <= 100; x++) {
    assert.ok(cutoffHz("LPF", x) < cutoffHz("LPF", x - 1), "LPF " + x);
    assert.ok(cutoffHz("HPF", x) > cutoffHz("HPF", x - 1), "HPF " + x);
  }
});

test("bars and grid lines are counted from the entry cue in the inherited tempo", () => {
  const meter = meterOf("segment", nodes);
  assert.equal(meter.fTempo, 120);
  assert.equal(syncTime("NextBar", 10, meter, 10.5), 12);
  assert.equal(syncTime("NextBeat", 10, meter, 10.6), 11);
  assert.equal(syncTime("NextGrid", 10, meter, 10.5), 14);
  assert.equal(syncTime("Immediate", 10, meter, 10.5), 10.5);
  assert.equal(syncTime("NextBar", 10, undefined, 10.5), 10.5);
});

test("the engine's sample grid and syncTime's seconds share the meter's units", () => {
  const meter = { fTempo: 120, uTimeSigBeatValue: 4, uTimeSigNumBeatsBar: 3, fGridPeriod: 1500, fGridOffset: 250 };
  assert.equal(meterUnit("NextBeat", meter), 0.5);
  assert.equal(meterUnit("NextBar", meter), 1.5);
  assert.equal(meterUnit("NextGrid", meter), 1.5);
  assert.equal(meterUnit("NextBar", meter, RATE), 72000);
  assert.equal(meterUnit("Immediate", meter, RATE), 0);
  // Where every point is a whole sample the two clocks find the same points.
  const catalog = new Catalog({ nodes: { s: { type: "CAkMusicSegment", AkMeterInfo: meter } }, segments: new Map() });
  const barAt = 2 * RATE;
  for (const wait of ["NextBeat", "NextBar", "NextGrid"])
    for (const lo of [barAt, barAt + 1, 3 * RATE + 7, 5 * RATE, 9 * RATE - 1])
      assert.equal(catalog.gridPoint("s", wait, barAt, lo), syncTime(wait, barAt / RATE, meter, lo / RATE) * RATE, wait + " " + lo);
});

test("a zero, negative or missing tempo or grid falls back to now", () => {
  const base = { fTempo: 120, uTimeSigBeatValue: 4, uTimeSigNumBeatsBar: 4 };
  for (const meter of [
    { ...base, fTempo: 0 },
    { ...base, uTimeSigBeatValue: 0 },
    { ...base, fTempo: -120 },
  ]) {
    assert.equal(syncTime("NextBeat", 10, meter, 10.5), 10.5);
    assert.equal(syncTime("NextBar", 10, meter, 10.5), 10.5);
  }
  for (const grid of [
    { fGridPeriod: 0 },
    { fGridPeriod: -1000 },
    { fGridPeriod: "x" },
    { fGridPeriod: 1000, fGridOffset: "Infinity" },
  ])
    assert.equal(syncTime("NextGrid", 10, { ...base, ...grid }, 10.5), 10.5);
  assert.equal(
    syncTime("NextGrid", 10, { ...base, fGridPeriod: 1000, fGridOffset: -250 }, 10.5),
    10.75,
  );
  assert.equal(
    syncTime("NextGrid", 10, { ...base, fGridPeriod: 1000, fGridOffset: "x" }, 10.5),
    11,
  );
});

test("a new fade starts from wherever the running one has reached", () => {
  const calls = [];
  const param = {
    cancelScheduledValues: (t) => calls.push(["cancel", t]),
    setValueAtTime: (v, t) => calls.push(["set", v, t]),
    linearRampToValueAtTime: (v, t) => calls.push(["ramp", v, t]),
  };
  const fader = new Fader(param, 1);
  assert.equal(param.value, 1);
  fader.set(0, 0, 2, 4);
  assert.equal(fader.at(1), 1);
  assert.equal(fader.at(4), 0.5);
  calls.length = 0;
  fader.set(1, 4, 4, 1);
  assert.deepEqual(calls, [
    ["cancel", 4],
    ["ramp", 0.5, 4],
    ["set", 0.5, 4],
    ["set", 0.5, 4],
    ["ramp", 1, 5],
  ]);
  // A change queued for later keeps the part of the ramp that plays first.
  calls.length = 0;
  fader.set(0, 4.5, 6, 0);
  assert.deepEqual(calls, [
    ["cancel", 4.5],
    ["ramp", 0.75, 4.5],
    ["set", 0.75, 4.5],
    ["ramp", 1, 5],
    ["ramp", 1, 6],
    ["set", 0, 6],
  ]);
  assert.equal(fader.at(5.5), 1);
  assert.equal(fader.at(7), 0);
});

test("switch tracks follow their group, which can follow a game parameter", () => {
  assert.equal(groupValue("health", {}, settings), "high");
  assert.equal(
    groupValue("health", { parameters: { hp: 0.2 } }, settings),
    "low",
  );
  const segment = {
    id: "segment",
    tracks: [{ id: "chooser" }, { id: "layer" }],
  };
  const takes = (sync, pinned) =>
    followSwitches(
      { chooser: 9, layer: 0 },
      segment,
      nodes,
      sync,
      settings,
      pinned,
    );
  assert.deepEqual(takes({}), { chooser: 1, layer: 0 });
  assert.deepEqual(takes({ parameters: { hp: 0 } }), {
    chooser: 0,
    layer: 0,
  });
  // A switch with no sub-track leaves the track silent rather than guessing.
  assert.deepEqual(takes({ groups: { health: "dead" } }), {
    chooser: -1,
    layer: 0,
  });
  assert.deepEqual(takes({}, { chooser: 9 }), { chooser: 9, layer: 0 });
});

test("a segment lists the states and parameters that reach it with names and ranges", () => {
  const segment = {
    id: "segment",
    tracks: [{ id: "layer" }, { id: "chooser" }],
  };
  assert.deepEqual(syncControls(segment, nodes, settings), {
    groups: [
      {
        id: "intensity",
        name: "Combat",
        fallback: NONE,
        states: [
          ["calm", "Calm"],
          ["fight", "Fight"],
        ],
      },
    ],
    parameters: [
      {
        id: "danger",
        name: "Game parameter danger",
        min: 0,
        max: 100,
        initial: 100,
      },
      { id: "hp", name: "Health", min: 0, max: 1, initial: 1 },
    ],
  });
});

test("a track's state volumes stay in their states and its switch setup is read", () => {
  const fade = [
    ["u32", 0],
    ["u32", 4],
    ["u32", 0],
  ];
  const payload = bytes(
    ["u32", 77], // object id
    ["u32", 0], // sources
    ["u8", 0],
    ["u32", 0], // clips
    ["u32", 0], // clip automation
    ["u8", 0],
    ["u8", 0], // effects
    ["u8", 0],
    ["u8", 0],
    ["u32", 0],
    ["u32", 5], // parent
    ["u8", 0],
    ["u8", 1], // one property: Volume +1.5 dB
    ["u8", 0],
    ["f32", 1.5],
    ["u8", 0], // no randomised properties
    ["u8", 0], // positioning
    ["u8", 0], // aux sends
    ["u32", 0],
    ["u8", 0],
    ["u8", 0], // virtual queue behaviour
    ["u32", 0],
    ["u8", 1], // one state-controlled property
    ["u8", 0],
    ["u16", 0],
    ["u8", 1], // one state group
    ["u32", 300],
    ["u8", 2], // NextBar
    ["u8", 1], // one state: Volume -108 dB
    ["u32", 301],
    ["u16", 1],
    ["u16", 0],
    ["f32", -108],
    ["u16", 0], // no RTPC curves
    ["u8", 3], // switch track
    ["u8", 0],
    ["u32", 400],
    ["u32", 401],
    ["u32", 2],
    ["u32", 401],
    ["u32", 402],
    ...fade,
    ["u32", 2],
    ["u32", 0],
    ...fade,
    ["u32", 100],
  );
  const [id, track] = parseObject(11, payload, "test");
  assert.equal(id, 77);
  assert.deepEqual(track.pProps, {
    AkPropBundle: { pID: { value: 0, label: "Volume" }, pValue: 1.5 },
  });
  const chunk = track.pStateChunks.AkStateGroupChunk;
  assert.equal(chunk.eStateSyncType.label, "NextBar");
  assert.equal(
    chunk.pStates.AkState["AkPropBundle<float,unsigned short>"].pProps
      .AkPropBundle.pValue,
    -108,
  );
  assert.equal(track.SwitchParams.uGroupID, 400);
  assert.deepEqual(track.SwitchParams.arSwitchAssoc, [401, 402]);
  assert.equal(track.TransParams.eSyncType.label, "NextBar");
  assert.equal(track.iLookAheadTime, 100);
});

test("Init.bnk settings yield transition times, parameter-driven switches and defaults", () => {
  const stmg = bytes(
    ["u16", 0],
    ["f32", -60],
    ["u16", 256],
    ["u16", 50],
    ["u32", 1], // state groups
    ["u32", 300],
    ["u32", 5000],
    ["u32", 1],
    ["u32", 301],
    ["u32", 302],
    ["u32", 2500],
    ["u32", 1], // switch groups
    ["u32", 400],
    ["u32", 500],
    ["u8", 0],
    ["u32", 2],
    ["f32", 0],
    ["u32", 401],
    ["u32", 9],
    ["f32", 0.5],
    ["u32", 402],
    ["u32", 9],
    ["u32", 2], // game parameters
    ["u32", 500],
    ["f32", 1],
    ["u32", 2], // filtering over time, 4 s up, 10 s down
    ["f32", 4],
    ["f32", 10],
    ["u8", 0],
    ["u32", 501],
    ["f32", 0],
    ["u32", 0], // no interpolation
    ["f32", 0],
    ["f32", 0],
    ["u8", 0],
    ["u32", 0],
  );
  assert.deepEqual(parseSettings(stmg), {
    stateGroups: {
      300: { transitionMs: 5000, transitions: [[301, 302, 2500]] },
    },
    switchGroups: {
      400: {
        parameter: 500,
        points: [
          [0, 401],
          [0.5, 402],
        ],
      },
    },
    parameters: { 500: 1, 501: 0 },
    ramps: { 500: { type: "FilteringOverTime", up: 4, down: 10 } },
  });
});

test("Library strip follows the scheduled state fade and the loudest active clip", () => {
  const player = new Player({}, nodes);
  player.settings = settings;
  player.ctx = { currentTime: 10.5 };
  player.sync = { groups: { intensity: "calm" } };
  const param = { cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} };
  const fader = new Fader(param, 10 ** (-108 / 20));
  const segment = { id: "segment", durationMs: 30000 };
  const voice = {
    id: segment.id, segment, start: 10, offset: 0, inherited: 0,
    volume: { gain: { value: 1 } },
    layers: new Map([["layer", { input: { gain: { value: 1 }, connect() {}, disconnect() {} }, automatic: {}, overridden: false }]]),
    meters: new Map(),
    master: { gain: { value: 1 } },
    faders: new Map([["layer", fader]]),
    clipGains: new Map([["layer", [
      { start: 10, end: 18, gains: [{ value: 0.25 }] },
      { start: 10, end: 16, gains: [{ value: 0.5 }] },
    ]]]),
  };
  player.current = voice;
  player.voices.add(voice);
  player.gameSync({ groups: { intensity: "fight" } });
  const level = (now) => {
    player.ctx.currentTime = now;
    return player.layerDb(segment, { id: "layer" });
  };
  near(level(11.9), -108 + 20 * Math.log10(0.5));
  near(level(13.25), 20 * Math.log10(0.25 * (10 ** (-108 / 20) + 10 ** (-6 / 20))));
  near(level(15), -6 + 20 * Math.log10(0.5));
  near(level(16), -6 + 20 * Math.log10(0.25));
  assert.equal(level(18), -Infinity);

  // Moving a mixer slider during playback takes control immediately.
  player.ctx.currentTime = 12;
  player.mix({ custom: true, levels: { layer: -3 } });
  near(level(12), -3 + 20 * Math.log10(0.5));
  player.gameSync({ groups: { intensity: "calm" } });
  near(level(13), -3 + 20 * Math.log10(0.5));
  player.mix({});
  near(level(13), 20 * Math.log10(fader.at(13) * 0.5));
});

test("a parameter glide runs through a pending bar change and can be cancelled independently", () => {
  const player = new Player({}, nodes);
  player.settings = settings;
  player.ctx = { currentTime: 0.5 };
  player.sync = { groups: {}, parameters: { danger: 0 } };
  const param = { cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} };
  const state = new Fader(param, 1), parameter = new Fader(param, 0);
  player.voices.add({ id: "segment", segment: { id: "segment" }, start: 0, offset: 0,
    faders: new Map([["layer", parameter]]), stateFaders: new Map([["layer", state]]) });
  const sync = { groups: { intensity: "fight" }, parameters: { danger: 100 } };
  player.gameSync({ ...sync, glides: { danger: { from: 0, to: 100, start: 0.5, end: 4.5, curve: "Linear" } } });
  near(state.at(1.5), 1);
  near(parameter.at(1.5), 0.25);
  player.ctx.currentTime = 1.5;
  player.gameSync(sync);
  near(parameter.at(1.6), 1);
  near(state.at(1.9), 1);
  near(state.at(7), 10 ** (-6 / 20));
});

test("returning to Original resumes a glide and a new flat target cancels it", () => {
  const player = new Player({}, nodes);
  player.settings = settings;
  player.ctx = { currentTime: 1.5 };
  const sync = { groups: {}, parameters: { danger: 100 } };
  player.sync = { ...sync, glides: { danger: { from: 0, to: 100, start: 0.5, end: 4.5, curve: "Linear" } } };
  const param = { cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} };
  const parameter = new Fader(param, 1);
  parameter.follow(player.glidePath("layer", player.sync, 1.5), 1.5);
  const voice = { layers: new Map(), volume: { gain: {} }, segment: {},
    start: 0, offset: 0, faders: new Map([["layer", parameter]]) };
  player.voices.add(voice);
  player.mix({}, voice);
  near(parameter.at(2.5), 0.5);
  player.gameSync({ ...sync, parameters: { danger: 25 } });
  near(parameter.at(4.5), 0.25);
});

test("missing state transition times and unrelated state changes leave valid parameter timing", () => {
  const before = { groups: { intensity: "unused" } };
  assert.equal(syncChange("layer", nodes, before, { groups: { intensity: "fight" } },
    { ...settings, stateGroups: { intensity: {} } }).seconds, 0);
  assert.equal(syncChange("layer", nodes, before, { parameters: { danger: 50 } }, settings).wait, "Immediate");
});

test("Library edits reverse from the audible value and preserve other active glides", () => {
  const ramp = { type: "SlewRate", up: 20, down: 10 };
  const settings = { ramps: { a: ramp, b: ramp } };
  const sync = parameters => ({ groups: {}, parameters });
  const rising = withParameterGlides(sync({}), sync({ a: 80, b: 60 }), settings, 10);
  const reversed = withParameterGlides(rising, sync({ b: 60 }), settings, 11);
  assert.deepEqual(reversed.glides.a, { from: 20, to: 0, start: 11, end: 13, curve: "Linear" });
  assert.equal(reversed.glides.b, rising.glides.b);
  assert.deepEqual(withParameterGlides(reversed, sync({ b: 60 }), settings, 14), sync({ b: 60 }));
});

test("stateProps accumType controls how active states combine on a property", () => {
  const makeNode = (accum) => ({
    pProps: { AkPropBundle: { pID: { value: 2, label: "LPF" }, pValue: 10 } },
    ...(accum && { stateProps: { AkStatePropertyInfo: { PropertyId: { value: 2, label: "LPF" }, accumType: { value: 0, label: accum }, inDb: 0 } } }),
    pStateChunks: {
      AkStateGroupChunk: [
        { ulStateGroupID: "G1", pStates: { AkState: { ulStateID: "a", "AkPropBundle<float,unsigned short>": { pProps: { AkPropBundle: { pID: { value: 2, label: "LPF" }, pValue: 20 } } } } } },
        { ulStateGroupID: "G2", pStates: { AkState: { ulStateID: "b", "AkPropBundle<float,unsigned short>": { pProps: { AkPropBundle: { pID: { value: 2, label: "LPF" }, pValue: 5 } } } } } },
        // Unrelated property on an active state must not participate in Exclusive/Multiply/Maximum.
        { ulStateGroupID: "G3", pStates: { AkState: { ulStateID: "c", "AkPropBundle<float,unsigned short>": { pProps: { AkPropBundle: { pID: { value: 0, label: "Volume" }, pValue: -6 } } } } } },
      ],
    },
  });
  const sync = { groups: { G1: "a", G2: "b", G3: "c" } };
  assert.equal(propertyValue("n", { n: makeNode(undefined) }, "LPF", { sync }), 35);
  assert.equal(propertyValue("n", { n: makeNode("Additive") }, "LPF", { sync }), 35);
  assert.equal(propertyValue("n", { n: makeNode("Exclusive") }, "LPF", { sync }), 5);
  assert.equal(propertyValue("n", { n: makeNode("Maximum") }, "LPF", { sync }), 20);
  const states = { sync, parts: ["states"] };
  assert.equal(propertyValue("n", { n: makeNode("Multiply") }, "LPF", states), 100);
  const negative = makeNode("Maximum");
  for (const chunk of negative.pStateChunks.AkStateGroupChunk)
    chunk.pStates.AkState["AkPropBundle<float,unsigned short>"].pProps.AkPropBundle.pValue *= -1;
  assert.equal(propertyValue("n", { n: negative }, "LPF", states), -5);
  assert.equal(propertyValue("n", { n: makeNode("Multiply") }, "LPF", { sync }), 1000);
});
