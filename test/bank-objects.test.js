import test from "node:test";
import assert from "node:assert/strict";
import { parseObject } from "../extractor/bank.js";
import {
  w, payload, base, children, musicNode, rules, playlistItem, source, rtpc,
  graph, states, fxObject, eqParams, gainParams, flangerParams,
} from "./helpers/bank-builder.js";

// Catalog JSON is hashed downstream, so key order is part of the contract.
function same(actual, expected) {
  assert.deepEqual(actual, expected);
  assert.equal(JSON.stringify(actual), JSON.stringify(expected));
}
const label = (value, text) => ({ value: String(value), label: text });
const queue = { eVirtualQueueBehavior: label(0, "FromBeginning") };
const linear = (time = 0, offset = 0) => ({
  transitionTime: String(time), eFadeCurve: label(4, "Linear"), iFadeOffset: String(offset),
});
const meter = {
  fGridPeriod: "1000.0", fGridOffset: "0.0", fTempo: "120.0",
  uTimeSigNumBeatsBar: "4", uTimeSigBeatValue: "4", bMeterInfoFlag: "0",
};
const item = (o = {}) => ({
  SegmentID: "0", playlistItemID: "0", NumChildren: "0", eRSType: label(0, "ContinuousSequence"),
  Loop: "1", LoopMin: "0", LoopMax: "0", Weight: "50000", wAvoidRepeatCount: "0",
  bIsUsingWeight: "0", bIsShuffle: "0", ...o,
});

test("a music segment reads its meter, stingers, duration and markers", () => {
  const [id, n] = parseObject(10, payload(1,
    musicNode({
      base: { parent: 9 },
      children: [5, 6],
      meter: { gridPeriod: 2000, gridOffset: 250.5, tempo: 96, beats: 3, beatValue: 8, flag: 1 },
      stingers: [{ trigger: 11, segment: 12, sync: 2, cue: 7, dontRepeat: -1, lookAhead: 1 }],
    }),
    w().d64(8000).u32(2).id(43573010).d64(0).str("Entry")
      .id(1539036744).d64(7500.25).str("Exit").build(),
  ), "b");
  assert.equal(id, "1");
  same(n, {
    type: "CAkMusicSegment",
    bank: "b",
    parent: ["9"],
    ...queue,
    Children: { ulNumChilds: "2", ulChildID: ["5", "6"] },
    children: ["5", "6"],
    AkMeterInfo: {
      fGridPeriod: "2000.0", fGridOffset: "250.5", fTempo: "96.0",
      uTimeSigNumBeatsBar: "3", uTimeSigBeatValue: "8", bMeterInfoFlag: "1",
    },
    pStingers: {
      CAkStinger: {
        TriggerID: "11", SegmentID: "12", SyncPlayAt: label(2, "NextBar"),
        uCueFilterHash: "7", DontRepeatTime: "-1", numSegmentLookAhead: "1",
      },
    },
    fDuration: "8000.0",
    pArrayMarkers: {
      AkMusicMarkerWwise: [
        { id: "43573010", fPosition: "0.0", pMarkerName: "Entry" },
        { id: "1539036744", fPosition: "7500.25", pMarkerName: "Exit" },
      ],
    },
  });
});

test("a segment with one child, two stingers and no markers keeps singletons and lists apart", () => {
  const [, n] = parseObject(10, payload(1,
    musicNode({ children: [5], stingers: [{ trigger: 1 }, { trigger: 2, sync: 1 }] }),
    w().d64(0.5).u32(0).build(),
  ), "b");
  same(n.Children, { ulNumChilds: "1", ulChildID: "5" });
  same(n.pStingers.CAkStinger.map((s) => [s.TriggerID, s.SyncPlayAt.label]),
    [["1", "Immediate"], ["2", "NextGrid"]]);
  assert.equal(n.fDuration, "0.5");
  assert.equal("pArrayMarkers" in n, false);
});

test("transition rules read source, destination and the optional transition object", () => {
  const [, n] = parseObject(13, payload(2,
    musicNode({ children: [20] }),
    rules([
      {
        src: [-1], dst: [20, 21], srcFade: { time: 500, offset: -10 }, sync: 2, postExit: 1,
        dstFade: { time: 250 }, jumpTo: 21, jumpType: 1, entry: 1, preEntry: 1,
        object: {
          segment: 30, fadeIn: { time: 100 }, fadeOut: { time: 200, curve: 9 }, preEntry: 1,
        },
      },
      {},
    ]),
    w().u32(1).build(),
    playlistItem({ segment: 20, id: 101, rsType: -1 }),
  ), "b");
  const blank = {
    uNumSrc: "0",
    uNumDst: "0",
    AkMusicTransSrcRule: {
      ...linear(), eSyncType: label(0, "Immediate"), uCueFilterHash: "0", bPlayPostExit: "0",
    },
    AkMusicTransDstRule: {
      ...linear(), uCueFilterHash: "0", uJumpToID: "0",
      eJumpToType: label(0, "StartOfPlaylist"), eEntryType: label(0, "EntryMarker"),
      bPlayPreEntry: "0", bDestMatchSourceCueName: "0",
    },
    AllocTransObjectFlag: "0",
  };
  same(n.pRules, {
    AkMusicTransitionRule: [
      {
        uNumSrc: "1",
        srcID: "-1",
        uNumDst: "2",
        dstID: ["20", "21"],
        AkMusicTransSrcRule: {
          ...linear(500, -10), eSyncType: label(2, "NextBar"), uCueFilterHash: "0",
          bPlayPostExit: "1",
        },
        AkMusicTransDstRule: {
          ...linear(250), uCueFilterHash: "0", uJumpToID: "21",
          eJumpToType: label(1, "SpecificItem"), eEntryType: label(1, "SameTime"),
          bPlayPreEntry: "1", bDestMatchSourceCueName: "0",
        },
        AllocTransObjectFlag: "1",
        AkMusicTransitionObject: {
          segmentID: "30",
          fadeInParams: linear(100),
          fadeOutParams: { transitionTime: "200", eFadeCurve: label(9, "Constant"), iFadeOffset: "0" },
          bPlayPreEntry: "1",
          bPlayPostExit: "0",
        },
      },
      blank,
    ],
  });
});

test("a music playlist keeps its tree and also lists every nested level after the root", () => {
  const [, n] = parseObject(13, payload(2,
    musicNode({ children: [20, 21] }),
    rules(),
    w().u32(4).build(),
    playlistItem({
      id: 100,
      children: [
        { segment: 20, id: 101, rsType: -1 },
        { id: 102, rsType: 3, loop: 0, shuffle: 1, children: [{ segment: 21, id: 103, rsType: -1, loop: 2 }] },
      ],
    }),
  ), "b");
  const leaf20 = item({ SegmentID: "20", playlistItemID: "101", eRSType: label(-1, "None") });
  const leaf21 = item({ SegmentID: "21", playlistItemID: "103", eRSType: label(-1, "None"), Loop: "2" });
  const random = item({
    playlistItemID: "102", NumChildren: "1", eRSType: label(3, "StepRandom"), Loop: "0",
    bIsShuffle: "1", pPlayList: { AkMusicRanSeqPlaylistItem: leaf21 },
  });
  const level1 = { AkMusicRanSeqPlaylistItem: [leaf20, random] };
  same(n.pPlayList, [
    { AkMusicRanSeqPlaylistItem: item({ playlistItemID: "100", NumChildren: "2", pPlayList: level1 }) },
    level1,
    { AkMusicRanSeqPlaylistItem: leaf21 },
  ]);
  // The flattened levels are the nested objects themselves, not copies.
  assert.equal(n.pPlayList[1], n.pPlayList[0].AkMusicRanSeqPlaylistItem.pPlayList);
  assert.equal(n.pPlayList[2], n.pPlayList[1].AkMusicRanSeqPlaylistItem[1].pPlayList);
  assert.equal("pRules" in n, false);
});

test("a music playlist with a childless root stays a single group", () => {
  const [, n] = parseObject(13, payload(2, musicNode(), rules(), w().u32(1).build(),
    playlistItem({ segment: 20, id: 101 })), "b");
  same(n.pPlayList, { AkMusicRanSeqPlaylistItem: item({ SegmentID: "20", playlistItemID: "101" }) });
});

test("a random/sequence container reads its mode and weighted items", () => {
  const [, n] = parseObject(5, payload(3,
    base({ parent: 7 }),
    w().zeros(22).u8(1).u8(0).build(),
    children([40, 41]),
    w().u16(2).id(40).s32(50000).id(41).s32(-1).build(),
  ), "b");
  same(n, {
    type: "CAkRanSeqCntr",
    bank: "b",
    parent: ["7"],
    ...queue,
    eMode: label(1, "Sequence"),
    Children: { ulNumChilds: "2", ulChildID: ["40", "41"] },
    children: ["40", "41"],
    pItems: {
      AkPlaylistItem: [
        { ulPlayID: "40", weight: "50000" },
        { ulPlayID: "41", weight: "-1" },
      ],
    },
  });
});

test("switch containers skip their switch header and actor mixers read only children", () => {
  const [, sw] = parseObject(6, payload(4, base(), w().zeros(10).build(), children([1])), "b");
  same(sw, { type: "CAkSwitchCntr", bank: "b", parent: ["0"], ...queue,
    Children: { ulNumChilds: "1", ulChildID: "1" }, children: ["1"] });
  const [, mixer] = parseObject(7, payload(5, base(), children()), "b");
  same(mixer, { type: "CAkActorMixer", bank: "b", parent: ["0"], ...queue,
    Children: { ulNumChilds: "0" } });
});

test("a layer container adds each layer's RTPC curves and per-child crossfade points", () => {
  const [, n] = parseObject(9, payload(6,
    base(),
    children([50]),
    w().u32(1).u32(900)
      .raw(rtpc([{ rtpcId: 77, param: 0, scaling: 2, points: [[0, -96, 4], [100, 0, 9]] }]))
      .zeros(5)
      .u32(1).u32(50).u32(2).raw(graph([[0, 1, 4], [1, 0, 4]]))
      .build(),
  ), "b");
  const curve = {
    RTPCID: "77", rtpcType: label(0, "GameParameter"), rtpcAccum: label(0, "None"),
    ParamID: label(0, "Volume"), rtpcCurveID: "0", eScaling: label(2, "dB"), ulSize: "2",
    pRTPCMgr: {
      AkRTPCGraphPoint: [
        { From: "0.0", To: "-96.0", Interp: label(4, "Linear") },
        { From: "100.0", To: "0.0", Interp: label(9, "Constant") },
      ],
    },
  };
  same(n.pRTPCMgr, [
    { RTPC: curve },
    curve.pRTPCMgr,
    {
      AkRTPCGraphPoint: [
        { From: "0.0", To: "1.0", Interp: label(4, "Linear") },
        { From: "1.0", To: "0.0", Interp: label(4, "Linear") },
      ],
    },
  ]);
});

test("attenuation reads its curve points and RTPC curves", () => {
  const [, n] = parseObject(14, payload(8,
    w().u8(0).u8(1).zeros(20).zeros(19)
      .u8(2).u8(0).u16(1).raw(graph([[0, 0, 4]]))
      .u8(1).u16(0)
      .raw(rtpc([{ rtpcId: 5, param: 3 }]))
      .build(),
  ), "b");
  same(n, {
    type: "CAkAttenuation",
    bank: "b",
    pRTPCMgr: [
      { AkRTPCGraphPoint: { From: "0.0", To: "0.0", Interp: label(4, "Linear") } },
      {
        RTPC: {
          RTPCID: "5", rtpcType: label(0, "GameParameter"), rtpcAccum: label(0, "None"),
          ParamID: label(3, "HPF"), rtpcCurveID: "0", eScaling: label(0, "None"), ulSize: "0",
        },
      },
    ],
  });
});

test("attenuation without the cone flag skips only the fixed header", () => {
  const [, n] = parseObject(14, payload(8, w().u8(0).u8(0).zeros(19).u8(0).u16(0).build()), "b");
  same(n, { type: "CAkAttenuation", bank: "b" });
});

test("effects report a duration only for the two known plugins with enough parameter bytes", () => {
  const fx = (type, plugin, params, tail = w().u8(0).u16(0).u8(0).u8(0).u16(0).build()) =>
    parseObject(type, payload(9, w().u32(plugin).u32(params.length).raw(params).build(), tail), "b")[1];
  const sine = label(0x00640002, "Wwise Sine"), silence = label(0x00650002, "Wwise Silence");
  same(fx(16, 0x00640002, w().f32(1).f32(2).f32(3.5).build()),
    { type: "CAkFxShareSet", bank: "b", fxID: sine, fDuration: "3.5" });
  same(fx(17, 0x00650002, w().f32(0.25).build()),
    { type: "CAkFxCustom", bank: "b", fxID: silence, fDuration: "0.25" });
  same(fx(16, 0x00640002, w().f32(1).f32(2).build()), { type: "CAkFxShareSet", bank: "b", fxID: sine });
  same(fx(17, 0x00650002, Buffer.alloc(0)), { type: "CAkFxCustom", bank: "b", fxID: silence });
  same(fx(16, 0x00660002, w().f32(9).build()), { type: "CAkFxShareSet", bank: "b", fxID: label(0x00660002, "?") });
  // Media references (5 bytes each) are skipped, then RTPC curves, states
  // and the plug-in property values follow.
  const tail = w().u8(2).zeros(10).raw(rtpc([{ rtpcId: 1 }]))
    .raw(states({ groups: [{ id: 300, sync: 2, states: [{ id: 301, props: [[0, -6]] }] }] }))
    .u16(0).build();
  const n = fx(16, 0x00650002, w().f32(2).build(), tail);
  same(Object.keys(n), ["type", "bank", "fxID", "fDuration", "pRTPCMgr", "pStateChunks"]);
  same(n.pStateChunks, {
    AkStateGroupChunk: {
      ulStateGroupID: "300", eStateSyncType: label(2, "NextBar"), ulNumStates: "1",
      pStates: {
        AkState: {
          ulStateID: "301",
          "AkPropBundle<float,unsigned short>": {
            cProps: "1",
            pProps: { AkPropBundle: { pID: label(0, "Volume"), pValue: "-6.0" } },
          },
        },
      },
    },
  });
});

// An effect object read to its last byte: parseObject's reader is not
// exposed, so the body is parsed again with a byte appended, which must be
// the one thing left over.
const effect = (type, body) => {
  const bytes = payload(9, body), [, n] = parseObject(type, bytes, "b");
  assert.throws(() => parseObject(type, bytes.subarray(0, -1), "b"), /CAkFx/, "every byte is read");
  return n;
};

test("a parametric EQ's three bands, output level and LFE flag are decoded", () => {
  const n = effect(17, fxObject({
    plugin: 0x00690003,
    params: eqParams({
      bands: [{ type: 4, gain: -6, freq: 120, q: 0.5, on: 1 }, { type: 6, gain: 3, freq: 2000, q: 2, on: 0 }, { type: 5, gain: -1.5, freq: 8000, q: 1, on: 1 }],
      output: -2, lfe: 1,
    }),
    rtpc: [{ rtpcId: 77, accum: 2, param: 6, points: [[-72, 0], [0, -12]] }],
    values: [[6, 2, 0.5]],
  }));
  same(Object.keys(n), ["type", "bank", "fxID", "AkParameterEQFXParams", "pRTPCMgr", "propertyValues"]);
  same(n.fxID, label(0x00690003, "Wwise Parametric EQ"));
  same(n.AkParameterEQFXParams, {
    Band: {
      EQModuleParams: [
        { eFilterType: label(4, "LowShelf"), fGain: "-6.0", fFrequency: "120.0", fQFactor: "0.5", bOnOff: "1" },
        { eFilterType: label(6, "Peaking"), fGain: "3.0", fFrequency: "2000.0", fQFactor: "2.0", bOnOff: "0" },
        { eFilterType: label(5, "HighShelf"), fGain: "-1.5", fFrequency: "8000.0", fQFactor: "1.0", bOnOff: "1" },
      ],
    },
    fOutputLevel: "-2.0",
    bProcessLFE: "1",
  });
  same(n.pRTPCMgr[0].RTPC.ParamID, label(6, "PluginParameter"), "the plug-in's own parameter index, not an AkPropID");
  same(n.propertyValues, { PluginPropertyValue: { propertyId: "6", rtpcAccum: label(2, "Additive"), fValue: "0.5" } });
});

test("a Gain effect keeps its full-band and LFE gains", () => {
  const n = effect(16, fxObject({ plugin: 0x008b0003, params: gainParams({ gain: 1, lfe: -3 }) }));
  same(n, { type: "CAkFxShareSet", bank: "b", fxID: label(0x008b0003, "Wwise Gain"), AkGainFXParams: { fFullbandGain: "1.0", fLFEGain: "-3.0" } });
});

test("a Flanger's parameters are decoded in their block's order", () => {
  const n = effect(16, fxObject({
    plugin: 0x007d0003,
    params: flangerParams({ delay: 0.5, dry: 1, ffwd: 0.75, fback: 0.25, depth: 40, frequency: 0.5, waveform: 1, phase: 90, phaseMode: 2, output: -3, mix: 30, lfo: 1, lfe: 1 }),
    media: [[0, 5]],
  }));
  same(n.AkFlangerFXParams, {
    "NonRTPC.fDelayTime": "0.5", "RTPC.fDryLevel": "1.0", "RTPC.fFfwdLevel": "0.75", "RTPC.fFbackLevel": "0.25",
    "RTPC.fModDepth": "40.0", "RTPC.modParams.lfoParams.fFrequency": "0.5",
    "RTPC.modParams.lfoParams.eWaveform": label(1, "Triangle"),
    "RTPC.modParams.lfoParams.fSmooth": "0.0", "RTPC.modParams.lfoParams.fPWM": "50.0",
    "RTPC.modParams.phaseParams.fPhaseOffset": "90.0", "RTPC.modParams.phaseParams.ePhaseMode": label(2, "Circular"),
    "RTPC.modParams.phaseParams.fPhaseSpread": "0.0", "RTPC.fOutputLevel": "-3.0", "RTPC.fWetDryMix": "30.0",
    "NonRTPC.bEnableLFO": "1", "NonRTPC.bProcessCenter": "0", "NonRTPC.bProcessLFE": "1",
  });
});

test("an effect plug-in not decoded, or a block of another size, is stepped over as before", () => {
  const room = effect(16, fxObject({ plugin: 0x00760003, params: Buffer.alloc(33, 1), values: [[3, 0, 1]] }));
  same(Object.keys(room), ["type", "bank", "fxID", "propertyValues"]);
  const odd = effect(17, fxObject({ plugin: 0x008b0003, params: Buffer.alloc(12) }));
  same(odd, { type: "CAkFxCustom", bank: "b", fxID: label(0x008b0003, "Wwise Gain") });
});

test("a music node keeps its effect list only when it overrides or has slots", () => {
  const node = (fx) => parseObject(7, payload(5, base({ fx }), children()), "b")[1];
  assert.equal(node().NodeInitialFxParams, undefined, "nothing to say");
  same(node({ override: 1 }).NodeInitialFxParams, { bIsOverrideParentFX: "1", uNumFx: "0" }, "an empty list of its own");
  same(node({ slots: [{ index: 0, id: 3025917178, shareSet: 1 }, { index: 2, id: 77, bypass: 1 }, { index: 3, rendered: 1 }] }).NodeInitialFxParams, {
    bIsOverrideParentFX: "0", uNumFx: "3", bBypassAll: "0",
    pFXChunk: {
      FXChunk: [
        { uFXIndex: "0", fxID: "3025917178", bBypass: "0", bShareSet: "1", bRendered: "0" },
        { uFXIndex: "2", fxID: "77", bBypass: "1", bShareSet: "0", bRendered: "0" },
        { uFXIndex: "3", fxID: "0", bBypass: "0", bShareSet: "0", bRendered: "1" },
      ],
    },
  });
  same(node({ override: 1, bypassAll: 1, slots: [{ id: 9 }] }).NodeInitialFxParams, {
    bIsOverrideParentFX: "1", uNumFx: "1", bBypassAll: "1",
    pFXChunk: { FXChunk: { uFXIndex: "0", fxID: "9", bBypass: "0", bShareSet: "0", bRendered: "0" } },
  });
});

test("node properties use id, integer, float and guessed readers by property", () => {
  const [, n] = parseObject(7, payload(5,
    base({
      props: [
        [75, ["id", -1]], // AttenuationID
        [74, ["s32", -1]], // Loop
        [0, -3], // Volume
        [200, 0.5], // unknown, float bits above 0x10000000
        [201, ["u32", 7]], // unknown, small integer
      ],
      ranges: [[1, -100, 100], [202, ["u32", 1], ["u32", 2]]],
    }),
    children(),
  ), "b");
  same(n.pProps, [
    {
      AkPropBundle: [
        { pID: label(75, "AttenuationID"), pValue: "-1" },
        { pID: label(74, "Loop"), pValue: "-1" },
        { pID: label(0, "Volume"), pValue: "-3.0" },
        { pID: label(200, "?"), pValue: "0.5" },
        { pID: label(201, "?"), pValue: "7" },
      ],
    },
    {
      AkPropBundle: [
        { pID: label(1, "Pitch"), min: "-100.0", max: "100.0" },
        { pID: label(202, "?"), min: "1", max: "2" },
      ],
    },
  ]);
});

test("a music track reads clips, clip automation and its media", () => {
  const [, n] = parseObject(11, payload(10,
    w().u32(1).raw(source({ media: 600 }))
      .u8(0)
      .u32(2)
      .u32(0).id(601).u32(0).id(0).d64(0).d64(10).d64(-5).d64(1000)
      .u32(1).id(600).u32(0).id(0).d64(1000).d64(0).d64(0).d64(2000.5)
      .u32(2)
      .u32(1)
      .u32(1).u32(3).u32(2).raw(graph([[0, 0, 4], [500, 1, 1]]))
      .build(),
    base({ parent: 70 }),
    w().u8(0).s32(-250).build(),
  ), "b");
  same(n, {
    type: "CAkMusicTrack",
    bank: "b",
    media: ["600", "601"],
    pPlaylist: {
      AkTrackSrcInfo: [
        {
          trackID: "0", sourceID: "601", cacheID: "0", eventID: "0", fPlayAt: "0.0",
          fBeginTrimOffset: "10.0", fEndTrimOffset: "-5.0", fSrcDuration: "1000.0",
        },
        {
          trackID: "1", sourceID: "600", cacheID: "0", eventID: "0", fPlayAt: "1000.0",
          fBeginTrimOffset: "0.0", fEndTrimOffset: "0.0", fSrcDuration: "2000.5",
        },
      ],
    },
    pItems: {
      AkClipAutomation: {
        uClipIndex: "1", eAutoType: label(3, "FadeIn"), uNumPoints: "2",
        pArrayGraphPoints: {
          AkRTPCGraphPoint: [
            { From: "0.0", To: "0.0", Interp: label(4, "Linear") },
            { From: "500.0", To: "1.0", Interp: label(1, "Sine") },
          ],
        },
      },
    },
    parent: ["70"],
    ...queue,
    eTrackType: label(0, "Normal"),
    iLookAheadTime: "-250",
  });
});

test("a sound skips a plugin source's parameter blob before its node parameters", () => {
  const [, n] = parseObject(2, payload(11,
    source({ plugin: 0x00650002, media: 7, blob: Buffer.from("abcdef") }),
    base({ parent: 12 }),
  ), "b");
  same(n, { type: "CAkSound", bank: "b", media: ["7"], parent: ["12"], ...queue });
});

test("node RTPC curves are listed and their points appended after them", () => {
  const [, n] = parseObject(7, payload(5,
    base({
      rtpc: [
        { rtpcId: 1, type: 3, accum: 2, param: 300, curveId: 9, scaling: 3, points: [[0, 1, 0]] },
        { rtpcId: 2 },
      ],
    }),
    children(),
  ), "b");
  const first = {
    RTPCID: "1", rtpcType: label(3, "State"), rtpcAccum: label(2, "Additive"),
    ParamID: label(300, "?"), rtpcCurveID: "9", eScaling: label(3, "Log"), ulSize: "1",
    pRTPCMgr: { AkRTPCGraphPoint: { From: "0.0", To: "1.0", Interp: label(0, "Log3") } },
  };
  const second = {
    RTPCID: "2", rtpcType: label(0, "GameParameter"), rtpcAccum: label(0, "None"),
    ParamID: label(0, "Volume"), rtpcCurveID: "0", eScaling: label(0, "None"), ulSize: "0",
  };
  same(n.pRTPCMgr, [{ RTPC: [first, second] }, first.pRTPCMgr]);
});

test("switch and state actions read their group and target", () => {
  const action = (code, tail) =>
    parseObject(3, payload(20, w().u16(code << 8).id(30).u8(0).u8(0).u8(0).raw(tail).build()), "b")[1];
  same(action(25, w().id(40).id(41).build()), {
    type: "CAkActionSetSwitch",
    bank: "b",
    action: { idExt: "30", ulSwitchGroupID: "40", ulSwitchStateID: "41" },
  });
  same(action(18, w().id(50).id(51).build()).action,
    { idExt: "30", ulStateGroupID: "50", ulTargetStateID: "51" });
  same(action(2, w().u8(0xe9).build()).action,
    { idExt: "30", eFadeCurve: label(9, "Constant") });
  same(action(4, Buffer.alloc(0)), { type: "CAkActionPlay", bank: "b", action: { idExt: "30" } });
  assert.equal(action(99, Buffer.alloc(0)).type, "CAkAction99");
});

test("actions keep their properties before the action-specific fields", () => {
  const [, n] = parseObject(3, payload(20,
    w().u16(4 << 8).id(30).u8(0).u8(1).u8(58).u32(250)
      .u8(0).build(),
  ), "b");
  same(n, {
    type: "CAkActionPlay",
    bank: "b",
    action: { idExt: "30" },
    pProps: { AkPropBundle: { pID: label(58, "DelayTime"), pValue: "250" } },
  });
});

test("events list their actions and unknown or bodiless types are handled by name", () => {
  same(parseObject(4, payload(1, w().vari(2).id(5).id(6).build()), "b"),
    ["1", { type: "CAkEvent", bank: "b", actions: ["5", "6"] }]);
  same(parseObject(4, payload(1, w().vari(0).build()), "b"), ["1", { type: "CAkEvent", bank: "b" }]);
  same(parseObject(8, payload(2), "b"), ["2", { type: "CAkBus", bank: "b" }]);
  assert.equal(parseObject(1, payload(3), "b"), null);
  assert.equal(parseObject(99, payload(3, Buffer.alloc(8)), "b"), null);
});

test("parse errors name the bank, object type, id and offset", () => {
  assert.throws(() => parseObject(10, payload(1, musicNode()), "MUS_Test"),
    /^Error: MUS_Test CAkMusicSegment 1 at 67\/67: /);
  // skip() advances before it checks, so the offset can pass the end.
  assert.throws(() => parseObject(5, payload(3, base(), Buffer.alloc(4)), "b"),
    /^Error: b CAkRanSeqCntr 3 at 57\/39: Truncated HIRC object$/);
  assert.throws(() => parseObject(3, payload(4, w().u16(25 << 8).build()), "b"),
    /^Error: b CAkActionSetSwitch 4 at 6\/6: /);
  // The id is read before the guarded body, so a short object throws as is.
  assert.throws(() => parseObject(2, Buffer.alloc(2), "b"), RangeError);
});
