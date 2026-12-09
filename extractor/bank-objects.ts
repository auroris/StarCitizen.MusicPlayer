// @ts-check
// HIRC object dispatch: one body parser per object type.
import { Reader, floating, group, labels } from "./bank-reader.js";
import { base, children, graph, props, rtpc, source, states } from "./bank-blocks.js";
import { PLUGIN, RANSEQ_BEFORE_MODE, RANSEQ_BITS, SWITCH_BEFORE_CHILDREN } from "./bank-layout.js";
import {
  flattenPlaylist, music, playlist, segment, switchTree, track, transitions,
} from "./bank-music.js";
/** @import { Built } from "./bank-reader.js" */
/** @import { Id } from "../types/catalog.js" */

/** HIRC object types by number, without their "CAk".
 * @type {Record<number, string>} */
export const names = {
  2: "Sound",
  4: "Event",
  5: "RanSeqCntr",
  6: "SwitchCntr",
  7: "ActorMixer",
  8: "Bus",
  9: "LayerCntr",
  10: "MusicSegment",
  11: "MusicTrack",
  12: "MusicSwitchCntr",
  13: "MusicRanSeqCntr",
  14: "Attenuation",
  15: "DialogueEvent",
  16: "FxShareSet",
  17: "FxCustom",
  18: "AuxBus",
};
// Action types: the high byte of the action's ulActionType (its low byte
// picks the target scope). Types not listed keep their number in the name.
export const ACTION = {
  Stop: 1,
  Pause: 2,
  Resume: 3,
  Play: 4,
  SetState: 18,
  SetGameParameter: 19,
  // The reset form, which the catalog has always named SetGameParameter.
  ResetGameParameter: 20,
  SetSwitch: 25,
  Seek: 30,
  PlayEvent: 33,
};
// Trigger is 27 from bank version 150 on and was 29 before it (wwiser's
// AkActionType). Star Citizen's version 154 music banks hold only 27s, and
// most name a stinger's trigger.
const TRIGGERS = [27, 29];
export const actions = Object.fromEntries([
  ...Object.entries(ACTION).map(([name, code]) =>
    [code, code === ACTION.ResetGameParameter ? "SetGameParameter" : name]),
  ...TRIGGERS.map((code) => [code, "Trigger"]),
]);
/** @param {Reader} r @param {Built} n */
export function parseAction(r, n) {
  const code = r.u16() >> 8;
  n.type = "CAkAction" + (actions[code] ?? code);
  n.action = r.fields("idExt:id");
  r.skip(1); // the action's bIsBus u8
  props(r, n);
  props(r, n, true);
  // Stop, Pause and Resume: the fade curve sits in the low bits of the
  // first byte after the properties.
  if (code >= ACTION.Stop && code <= ACTION.Resume) {
    const curve = r.u8() & 31;
    n.action.eFadeCurve = { value: String(curve), label: labels.AkCurveInterpolation[curve] ?? "?" };
  }
  if (code === ACTION.SetState)
    Object.assign(
      n.action,
      r.fields("ulStateGroupID:id ulTargetStateID:id"),
    );
  if (code === ACTION.SetSwitch)
    Object.assign(
      n.action,
      r.fields("ulSwitchGroupID:id ulSwitchStateID:id"),
    );
  // Only the set form is read: no reset action exists to check it against.
  if (code === ACTION.SetGameParameter) {
    const set = r.fields(
      "eFadeCurve:u8:AkCurveInterpolation bBypassTransition:u8 eValueMeaning:u8 base:f32 min:f32 max:f32",
    );
    set.eValueMeaning = {
      value: set.eValueMeaning,
      label: ["Default", "Independent", "Offset"][set.eValueMeaning] ?? "?",
    };
    Object.assign(n.action, set);
    r.list(r.vari(), () => r.skip(5));
  }
}
/** @param {Reader} r @param {Built} n */
export function parseEvent(r, n) {
  const ids = r.list(r.vari(), () => r.id());
  if (ids.length) n.actions = ids;
}
/** @param {Reader} r @param {Built} n */
export function parseSegment(r, n) {
  music(r, n);
  segment(r, n);
}
/** @param {Reader} r @param {Built} n */
export function parseMusicSwitch(r, n) {
  music(r, n);
  transitions(r, n);
  switchTree(r, n);
}
/** @param {Reader} r @param {Built} n */
export function parseMusicRanSeq(r, n) {
  music(r, n);
  transitions(r, n);
  r.skip(4);
  playlist(r, n, 1);
  flattenPlaylist(n);
}
/** @param {Reader} r @param {Built} n */
export function parseSound(r, n) {
  source(r, n);
  base(r, n);
}
/** @param {Reader} r @param {Built} n */
export function parseRanSeq(r, n) {
  base(r, n);
  r.skip(RANSEQ_BEFORE_MODE);
  Object.assign(n, r.fields("eMode:u8:AkContainerMode"));
  r.skip(RANSEQ_BITS);
  children(r, n);
  group(
    n,
    "pItems",
    "AkPlaylistItem",
    r.list(r.u16(), () => r.fields("ulPlayID:id weight:s32")),
  );
}
/** @param {Reader} r @param {Built} n */
export function parseSwitch(r, n) {
  base(r, n);
  r.skip(SWITCH_BEFORE_CHILDREN);
  children(r, n);
}
/** @param {Reader} r @param {Built} n */
export function parseActorMixer(r, n) {
  base(r, n);
  children(r, n);
}
/** @param {Reader} r @param {Built} n */
export function parseLayer(r, n) {
  base(r, n);
  children(r, n);
  r.list(r.u32(), () => {
    r.skip(4);
    rtpc(r, n);
    r.skip(5);
    r.list(r.u32(), () => {
      r.skip(4);
      group(n, "pRTPCMgr", "AkRTPCGraphPoint", graph(r, r.u32()));
    });
  });
}
/** @param {Reader} r @param {Built} n */
export function parseAttenuation(r, n) {
  r.skip(1);
  if (r.u8() & 1) r.skip(20);
  r.skip(19);
  r.list(r.u8(), () => {
    r.skip(1);
    group(n, "pRTPCMgr", "AkRTPCGraphPoint", graph(r, r.u16()));
  });
  rtpc(r, n);
}
// The effect plug-ins whose parameter blocks are decoded (bank-layout.js
// PLUGIN), under wwiser's names for the block and its fields.
/** @type {Map<number, { id: number, size: number, read: (r: Reader) => [string, Built] }>} */
const EFFECTS = new Map(/** @type {[{ id: number, size: number }, (r: Reader) => [string, Built]][]} */ ([
  [PLUGIN.parametricEQ, (r) => {
    /** @type {Built} */
    const p = {};
    group(p, "Band", "EQModuleParams", r.list(PLUGIN.parametricEQ.bands, () =>
      r.fields("eFilterType:u32:AkFilterType fGain:f32 fFrequency:f32 fQFactor:f32 bOnOff:u8")));
    return ["AkParameterEQFXParams", Object.assign(p, r.fields("fOutputLevel:f32 bProcessLFE:u8"))];
  }],
  [PLUGIN.gain, (r) => ["AkGainFXParams", r.fields("fFullbandGain:f32 fLFEGain:f32")]],
  [PLUGIN.flanger, (r) => ["AkFlangerFXParams", r.fields(
    "NonRTPC.fDelayTime:f32 RTPC.fDryLevel:f32 RTPC.fFfwdLevel:f32 RTPC.fFbackLevel:f32 RTPC.fModDepth:f32 " +
    "RTPC.modParams.lfoParams.fFrequency:f32 RTPC.modParams.lfoParams.eWaveform:u32:AkFlangerWaveform " +
    "RTPC.modParams.lfoParams.fSmooth:f32 RTPC.modParams.lfoParams.fPWM:f32 " +
    "RTPC.modParams.phaseParams.fPhaseOffset:f32 RTPC.modParams.phaseParams.ePhaseMode:u32:AkFlangerPhaseMode " +
    "RTPC.modParams.phaseParams.fPhaseSpread:f32 RTPC.fOutputLevel:f32 RTPC.fWetDryMix:f32 " +
    "NonRTPC.bEnableLFO:u8 NonRTPC.bProcessCenter:u8 NonRTPC.bProcessLFE:u8")]],
]).map(([plugin, read]) => [plugin.id, { ...plugin, read }]));
/** @type {Record<number, string>} */
const PLUGIN_NAMES = {
  [PLUGIN.parametricEQ.id]: "Wwise Parametric EQ",
  [PLUGIN.gain.id]: "Wwise Gain",
  [PLUGIN.flanger.id]: "Wwise Flanger",
  0x00640002: "Wwise Sine",
  0x00650002: "Wwise Silence",
};
// CAkFxBase: the plug-in id (fxID), its parameter block, decoded for the
// plug-ins in EFFECTS and stepped over for the others (of which only the two
// time-based source plug-ins give a duration), the media list, the RTPC
// curves, whose ParamID is the plug-in's own parameter index, the state
// chunks and the plug-in property values.
/** @param {Reader} r @param {Built} n */
export function parseFx(r, n) {
  const plugin = r.u32(),
    size = r.u32(),
    need = plugin === 0x00640002 ? 12 : 4,
    effect = EFFECTS.get(plugin);
  n.fxID = { value: String(plugin), label: PLUGIN_NAMES[plugin] ?? "?" };
  if (size >= need && [0x00640002, 0x00650002].includes(plugin))
    n.fDuration = floating(
      r.bytes.readFloatLE(r.pos + (plugin === 0x00640002 ? 8 : 0)),
    );
  if (effect && size === effect.size) {
    const [key, params] = effect.read(r);
    n[key] = params;
  } else r.skip(size);
  r.skip(r.u8() * 5);
  // Not an AkPropID here: the plug-in numbers its own parameters.
  for (const c of rtpc(r, n)) c.ParamID.label = "PluginParameter";
  states(r, n);
  group(n, "propertyValues", "PluginPropertyValue", r.list(r.u16(), () =>
    r.fields("propertyId:vari rtpcAccum:u8:AkRtpcAccum fValue:f32")));
}
// A Map keeps the strict numeric match of the type checks it replaced.
export const parsers = new Map([
  [3, parseAction],
  [4, parseEvent],
  [11, track],
  [10, parseSegment],
  [12, parseMusicSwitch],
  [13, parseMusicRanSeq],
  [2, parseSound],
  [5, parseRanSeq],
  [6, parseSwitch],
  [7, parseActorMixer],
  [9, parseLayer],
  [14, parseAttenuation],
  [16, parseFx],
  [17, parseFx],
]);
// `onSource(id, banked)` hears of each recording the object plays
// (bank-blocks.js source()).
/**
 * @param {number} type @param {Buffer} bytes @param {string} bank
 * @param {(id: Id, banked: boolean) => void} [onSource]
 * @returns {[Id, Built] | null}
 */
export function parseObject(type, bytes, bank, onSource) {
  const r = new Reader(bytes),
    id = r.id(),
    /** @type {Built} */
    n = { type: "CAk" + names[type], bank };
  r.onSource = onSource;
  try {
    const parse = parsers.get(type);
    if (parse) parse(r, n);
    else if (!names[type]) return null;
  } catch (e) {
    throw Error(
      bank +
        " " +
        n.type +
        " " +
        id +
        " at " +
        r.pos +
        "/" +
        bytes.length +
        ": " +
        /** @type {Error} */ (e).message,
    );
  }
  if (n.media) n.media = [...new Set(n.media)];
  return [id, n];
}
