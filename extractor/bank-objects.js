// HIRC object dispatch: one body parser per object type.
import enums from "./bank-enums.json" with { type: "json" };
import { Reader, floating, group } from "./bank-reader.js";
import { base, children, graph, props, rtpc, source, states } from "./bank-blocks.js";
import {
  flattenPlaylist, music, playlist, segment, switchTree, track, transitions,
} from "./bank-music.js";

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
export const actions = {
  1: "Stop",
  2: "Pause",
  3: "Resume",
  4: "Play",
  18: "SetState",
  19: "SetGameParameter",
  20: "SetGameParameter",
  25: "SetSwitch",
  27: "Trigger",
  29: "Trigger",
  30: "Seek",
  33: "PlayEvent",
};
export function parseAction(r, n) {
  const code = r.u16() >> 8;
  n.type = "CAkAction" + (actions[code] ?? code);
  n.action = r.fields("idExt:id");
  r.skip(1);
  props(r, n);
  props(r, n, true);
  // Stop, Pause and Resume: the fade curve sits in the low bits of the
  // first byte after the properties.
  if (code >= 1 && code <= 3) {
    const curve = r.u8() & 31;
    n.action.eFadeCurve = { value: String(curve), label: enums.AkCurveInterpolation[curve] ?? "?" };
  }
  if (code === 18)
    Object.assign(
      n.action,
      r.fields("ulStateGroupID:id ulTargetStateID:id"),
    );
  if (code === 25)
    Object.assign(
      n.action,
      r.fields("ulSwitchGroupID:id ulSwitchStateID:id"),
    );
  // Only the set form is read: no reset action exists to check it against.
  if (code === 19) {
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
export function parseEvent(r, n) {
  const ids = r.list(r.vari(), () => r.id());
  if (ids.length) n.actions = ids;
}
export function parseSegment(r, n) {
  music(r, n);
  segment(r, n);
}
export function parseMusicSwitch(r, n) {
  music(r, n);
  transitions(r, n);
  switchTree(r, n);
}
export function parseMusicRanSeq(r, n) {
  music(r, n);
  transitions(r, n);
  r.skip(4);
  playlist(r, n, 1);
  flattenPlaylist(n);
}
export function parseSound(r, n) {
  source(r, n);
  base(r, n);
}
export function parseRanSeq(r, n) {
  base(r, n);
  r.skip(22);
  Object.assign(n, r.fields("eMode:u8:AkContainerMode"));
  r.skip(1);
  children(r, n);
  group(
    n,
    "pItems",
    "AkPlaylistItem",
    r.list(r.u16(), () => r.fields("ulPlayID:id weight:s32")),
  );
}
export function parseSwitch(r, n) {
  base(r, n);
  r.skip(10);
  children(r, n);
}
export function parseActorMixer(r, n) {
  base(r, n);
  children(r, n);
}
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
// Only the two time-based plugins expose a duration in their parameters.
export function parseFx(r, n) {
  const plugin = r.u32(),
    size = r.u32(),
    need = plugin === 0x00640002 ? 12 : 4;
  if (size >= need && [0x00640002, 0x00650002].includes(plugin))
    n.fDuration = floating(
      r.bytes.readFloatLE(r.pos + (plugin === 0x00640002 ? 8 : 0)),
    );
  r.skip(size);
  r.skip(r.u8() * 5);
  rtpc(r, n);
  states(r, n);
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
export function parseObject(type, bytes, bank) {
  const r = new Reader(bytes),
    id = r.id(),
    n = { type: "CAk" + names[type], bank };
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
        e.message,
    );
  }
  if (n.media) n.media = [...new Set(n.media)];
  return [id, n];
}
