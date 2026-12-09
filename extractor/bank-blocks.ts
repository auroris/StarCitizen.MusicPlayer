// @ts-check
// Sub-structures shared by HIRC node types: graph points, property bundles,
// RTPC curves, state chunks, node base parameters, children and sources.
import { append, group, labels, singleton } from "./bank-reader.js";
import { BASE, FX_SLOT, HAS_AUX, SOURCE_TAIL, STREAMED } from "./bank-layout.js";
/** @import { Built, Reader } from "./bank-reader.js" */
/** @import { Decimal, PropEntry } from "../types/catalog.js" */

/** @param {Reader} r @param {number} count */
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
/** An object's property bundle, or with `range` its Randomizer ranges; with
 * `state`, a state's (16-bit ids, floats only).
 * @param {Reader} r @param {Built} n */
export function props(r, n, range = false, state = false) {
  const ids = r.list(state ? r.u16() : r.u8(), () =>
    state ? r.u16() : r.u8(),
  );
  /** @param {string} label @returns {Decimal} */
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
      // A state's properties are numbered like an object's own (see rtpc()).
      const label = labels.AkPropID[id] ?? "?";
      /** @type {PropEntry} */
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
// ParamID is the property's AkPropID in bank version 154, not the separate
// curve-parameter numbering of older banks (0 Volume, 1 LFE, 2 Pitch, 3 LPF,
// 4 HPF). Star Citizen's banks show it: the curves on id 1 run over ±4800
// (cents) and one is driven by a parameter named Pitch; those on 2 and 3
// accumulate as filters with values 0 to 100; 12 is driven by
// Auxiliary_Send_Volume and 42 (Positioning_TypeBlend) runs 0 to 100 on
// distance. wwiser reads it the same way from its commit 33ba020 on
// (https://github.com/bnnm/wwiser/issues/72); before that it printed the
// older names. On an effect the id is the plug-in's own parameter.
/** @param {Reader} r @param {Built} n */
export function rtpc(r, n) {
  const curves = r.list(r.u16(), () => {
    const block = r.fields(
      "RTPCID:id rtpcType:u8:AkRtpcType rtpcAccum:u8:AkRtpcAccum ParamID:vari:AkPropID rtpcCurveID:id eScaling:u8:AkCurveScaling ulSize:u16",
    );
    group(block, "pRTPCMgr", "AkRTPCGraphPoint", graph(r, +block.ulSize));
    return block;
  });
  group(n, "pRTPCMgr", "RTPC", curves);
  for (const c of curves) if (c.pRTPCMgr) append(n, "pRTPCMgr", c.pRTPCMgr);
  return curves;
}
// State properties stay inside their state: they only apply while the game
// holds that state, so they must not be read as the node's own properties.
/** @param {Reader} r @param {Built} n */
export function states(r, n) {
  r.list(r.vari(), () => {
    r.vari();
    r.skip(BASE.stateProperty);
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
// The effect list at the start of NodeBaseParams (bank-layout.js BASE), as
// NodeInitialFxParams: kept only for an object that overrides its parent's
// effects or has slots, so the many with neither carry nothing. An object
// that overrides uses its own list, even an empty one; the others inherit
// their parent's.
/** @param {Reader} r @param {Built} n */
export function fx(r, n) {
  const override = r.u8(),
    count = r.u8();
  if (!override && !count) return;
  /** @type {Built} */
  const p = { bIsOverrideParentFX: String(override), uNumFx: String(count) };
  if (count) {
    p.bBypassAll = String(r.u8());
    const slots = r.list(count, () => {
      const slot = r.fields("uFXIndex:u8 fxID:id"),
        bits = r.u8();
      for (const [key, bit] of /** @type {const} */ ([["bBypass", FX_SLOT.bypass], ["bShareSet", FX_SLOT.shareSet], ["bRendered", FX_SLOT.rendered]]))
        slot[key] = bits & bit ? "1" : "0";
      return slot;
    });
    group(p, "pFXChunk", "FXChunk", slots);
  }
  n.NodeInitialFxParams = p;
}
// NodeBaseParams: of it the catalog keeps the effect list, the parent, the
// property bundles, the virtual voice behaviour, the state chunks and the
// RTPC curves. The sizes stepped over are named in bank-layout.js.
/** @param {Reader} r @param {Built} n */
export function base(r, n) {
  fx(r, n);
  r.skip(BASE.metadataOverride);
  r.skip(r.u8() * BASE.metadataSlot);
  r.skip(BASE.overrideBus);
  n.parent = [r.id()];
  r.skip(BASE.priorityBits);
  props(r, n);
  props(r, n, true);
  // uBitsPositioning: bit 0 overrides the parent's positioning, bit 1 has
  // 3D; bits 5-6, e3DPositionType, are non-zero when it follows a path.
  const position = r.u8();
  if ((position & 3) === 3) {
    r.skip(BASE.bits3d);
    if ((position >> 5) & 3) {
      r.skip(BASE.pathMode);
      r.skip(r.u32() * BASE.pathVertex);
      r.skip(r.u32() * BASE.pathItem);
    }
  }
  if (r.u8() & HAS_AUX) r.skip(BASE.auxBuses);
  r.skip(BASE.beforeVirtualQueue);
  Object.assign(n, r.fields("eVirtualQueueBehavior:u8:AkVirtualQueueBehavior"));
  r.skip(BASE.afterVirtualQueue);
  states(r, n);
  rtpc(r, n);
}
/** @param {Reader} r @param {Built} n */
export function children(r, n) {
  const count = r.u32();
  n.Children = { ulNumChilds: String(count) };
  if (count) {
    n.children = r.list(count, () => r.id());
    n.Children.ulChildID = singleton(n.children);
  }
}
// AkBankSourceData: ulPluginID u32, StreamType u8, the source id, the rest
// of its media information, then a source plugin's (type 2 in the plugin
// id's low nibble) sized parameter block. The reader's `onSource(id, banked)`
// hears of each source: `banked` says a bank may hold its recording, which a
// source plug-in (Wwise Silence, Sine) does not have and a streamed source
// keeps in a .wem file alone.
/** @param {Reader} r @param {Built} n */
export function source(r, n) {
  const plugin = r.u32();
  r.skip(1);
  const stream = r.bytes[r.pos - 1],
    id = r.id();
  (n.media ??= []).push(id);
  r.onSource?.(id, (plugin & 15) !== 2 && stream !== STREAMED);
  r.skip(SOURCE_TAIL);
  if ((plugin & 15) === 2) r.skip(r.u32());
}
