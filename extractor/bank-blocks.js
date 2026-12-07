// Sub-structures shared by HIRC node types: graph points, property bundles,
// RTPC curves, state chunks, node base parameters, children and sources.
import enums from "./bank-enums.json" with { type: "json" };
import { append, group, singleton } from "./bank-reader.js";

export function graph(r, count) {
  return r.list(count, () =>
    r.fields("From:f32 To:f32 Interp:u32:AkCurveInterpolation"),
  );
}
export const ID_PROPS = new Set([
  "AttachedPluginFXID",
  "AttenuationID",
  "MidiTargetNode",
  "HDRBusGameParam",
]);
export const INT_PROPS = new Set([
  "DelayTime",
  "TransitionTime",
  "Loop",
  "MaxNumInstances",
  "DialogueMode",
  "BypassFX",
  "BypassAllFX",
  "BypassAllMetadata",
  "MidiTrackingRootNote",
  "MidiPlayOnNoteType",
  "MidiKeyRangeMin",
  "MidiKeyRangeMax",
  "MidiVelocityRangeMin",
  "MidiVelocityRangeMax",
  "MidiChannelMask",
  "MidiTempoSource",
  "Positioning_EnableAttenuation",
  "Positioning_Cone_AttenuationOnOff",
]);
export function props(r, n, range = false, state = false) {
  const ids = r.list(state ? r.u16() : r.u8(), () =>
    state ? r.u16() : r.u8(),
  );
  const value = (label) => {
    if (state) return r.f32();
    if (ID_PROPS.has(label)) return r.id();
    if (INT_PROPS.has(label)) return String(r.u32() | 0);
    if (label && label !== "?") return r.f32();
    return r.bytes.readUInt32LE(r.pos) > 0x10000000 ? r.f32() : String(r.u32());
  };
  group(
    n,
    "pProps",
    "AkPropBundle",
    ids.map((id) => {
      const label = enums[state ? "AkRTPC_ParameterID" : "AkPropID"][id] ?? "?";
      const entry = {
        pID: {
          value: String(id),
          label,
        },
      };
      if (range) {
        entry.min = value(label);
        entry.max = value(label);
      } else entry.pValue = value(label);
      return entry;
    }),
  );
}
export function rtpc(r, n) {
  const curves = r.list(r.u16(), () => {
    const block = r.fields(
      "RTPCID:id rtpcType:u8:AkRtpcType rtpcAccum:u8:AkRtpcAccum ParamID:vari:AkRTPC_ParameterID rtpcCurveID:id eScaling:u8:AkCurveScaling ulSize:u16",
    );
    group(block, "pRTPCMgr", "AkRTPCGraphPoint", graph(r, +block.ulSize));
    return block;
  });
  group(n, "pRTPCMgr", "RTPC", curves);
  for (const c of curves) if (c.pRTPCMgr) append(n, "pRTPCMgr", c.pRTPCMgr);
}
// State properties stay inside their state: they only apply while the game
// holds that state, so they must not be read as the node's own properties.
export function states(r, n) {
  r.list(r.vari(), () => {
    r.vari();
    r.skip(2);
  });
  const groups = r.list(r.vari(), () => {
    const g = r.fields(
      "ulStateGroupID:id eStateSyncType:u8:AkSyncType ulNumStates:vari",
    );
    group(
      g,
      "pStates",
      "AkState",
      r.list(+g.ulNumStates, () => {
        const state = r.fields("ulStateID:id");
        const bundle = { cProps: String(r.bytes.readUInt16LE(r.pos)) };
        props(r, bundle, false, true);
        state["AkPropBundle<float,unsigned short>"] = bundle;
        return state;
      }),
    );
    return g;
  });
  group(n, "pStateChunks", "AkStateGroupChunk", groups);
}
export function base(r, n) {
  r.skip(1);
  const fx = r.u8();
  if (fx) r.skip(1 + 6 * fx);
  r.skip(1);
  r.skip(r.u8() * 6);
  r.skip(4);
  n.parent = [r.id()];
  r.skip(1);
  props(r, n);
  props(r, n, true);
  const position = r.u8();
  if ((position & 3) === 3) {
    r.skip(1);
    if ((position >> 5) & 3) {
      r.skip(5);
      r.skip(r.u32() * 16);
      r.skip(r.u32() * 20);
    }
  }
  if (r.u8() & 8) r.skip(16);
  r.skip(5);
  Object.assign(n, r.fields("eVirtualQueueBehavior:u8:AkVirtualQueueBehavior"));
  r.skip(4);
  states(r, n);
  rtpc(r, n);
}
export function children(r, n) {
  const count = r.u32();
  n.Children = { ulNumChilds: String(count) };
  if (count) {
    n.children = r.list(count, () => r.id());
    n.Children.ulChildID = singleton(n.children);
  }
}
export function source(r, n) {
  const plugin = r.u32();
  r.skip(1);
  (n.media ??= []).push(r.id());
  r.skip(9);
  if ((plugin & 15) === 2) r.skip(r.u32());
}
