// Wwise v154 HIRC layout and enumeration names follow bnnm's wwiser format research.
import enums from "./bank-enums.json" with { type: "json" };

const singleton = (xs) => (xs.length === 1 ? xs[0] : xs);
function append(obj, key, value) {
  if (!(key in obj)) obj[key] = value;
  else obj[key] = [].concat(obj[key], value);
}
function floating(value) {
  if (Object.is(value, -0)) return "-0.0";
  if (Number.isInteger(value) && Math.abs(value) < 1e16) return value + ".0";
  if (value && Math.abs(value) < 1e-4)
    return value.toExponential().replace(/e([+-])(\d)$/, "e$10$2");
  return String(value);
}
class Reader {
  constructor(bytes) {
    this.bytes = bytes;
    this.pos = 0;
  }
  skip(n) {
    this.pos += n;
    if (this.pos > this.bytes.length) throw Error("Truncated HIRC object");
  }
  u8() {
    return this.bytes.readUInt8(this.pos++);
  }
  u16() {
    const v = this.bytes.readUInt16LE(this.pos);
    this.pos += 2;
    return v;
  }
  u32() {
    const v = this.bytes.readUInt32LE(this.pos);
    this.pos += 4;
    return v;
  }
  f32() {
    const v = this.bytes.readFloatLE(this.pos);
    this.pos += 4;
    return floating(v);
  }
  d64() {
    const v = this.bytes.readDoubleLE(this.pos);
    this.pos += 8;
    return floating(v);
  }
  vari() {
    let count = 0, v = 0,
      b;
    do {
      b = this.u8();
      v = v * 128 + (b & 127);
      if (++count > 5 || v > 0xffffffff) throw Error("Invalid variable-length bank integer");
    } while (b & 128);
    return v;
  }
  id() {
    const n = this.u32();
    return String(n === 0xffffffff ? -1 : n);
  }
  str() {
    const end = this.bytes.indexOf(0, this.pos);
    if (end < 0) throw Error("Unterminated bank string");
    const v = this.bytes.toString("utf8", this.pos, end);
    this.pos = end + 1;
    return v;
  }
  list(count, fn) {
    if (count > this.bytes.length - this.pos)
      throw Error("Invalid bank list length " + count);
    return Array.from({ length: count }, (_, i) => fn(i));
  }
  // Layout tokens are field:type:optionalEnum. Catalog fields retain their
  // decimal text and optional Wwise labels for existing player sessions.
  fields(spec) {
    const out = {};
    for (const token of spec.split(" ")) {
      const [key, type = "u32", fmt] = token.split(":");
      let v =
        type === "s32"
          ? this.u32() | 0
          : type === "s16"
            ? (this.u16() << 16) >> 16
            : this[type]();
      out[key] = fmt
        ? { value: String(v), label: enums[fmt][v] ?? "?" }
        : String(v);
    }
    return out;
  }
}
function group(out, key, name, items) {
  if (items.length) append(out, key, { [name]: singleton(items) });
}
function graph(r, count) {
  return r.list(count, () =>
    r.fields("From:f32 To:f32 Interp:u32:AkCurveInterpolation"),
  );
}
const ID_PROPS = new Set([
  "AttachedPluginFXID",
  "AttenuationID",
  "MidiTargetNode",
  "HDRBusGameParam",
]);
const INT_PROPS = new Set([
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
function props(r, n, range = false, state = false) {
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
function rtpc(r, n) {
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
function states(r, n) {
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
function base(r, n) {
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
function children(r, n) {
  const count = r.u32();
  n.Children = { ulNumChilds: String(count) };
  if (count) {
    n.children = r.list(count, () => r.id());
    n.Children.ulChildID = singleton(n.children);
  }
}
function source(r, n) {
  const plugin = r.u32();
  r.skip(1);
  (n.media ??= []).push(r.id());
  r.skip(9);
  if ((plugin & 15) === 2) r.skip(r.u32());
}
function track(r, n) {
  r.list(r.u32(), () => source(r, n));
  r.skip(1);
  const clips = r.list(r.u32(), () =>
    r.fields(
      "trackID sourceID:id cacheID eventID:id fPlayAt:d64 fBeginTrimOffset:d64 fEndTrimOffset:d64 fSrcDuration:d64",
    ),
  );
  for (const clip of clips) (n.media ??= []).push(clip.sourceID);
  group(n, "pPlaylist", "AkTrackSrcInfo", clips);
  if (clips.length) r.skip(4);
  group(
    n,
    "pItems",
    "AkClipAutomation",
    r.list(r.u32(), () => {
      const a = r.fields(
        "uClipIndex eAutoType:u32:AkClipAutomationType uNumPoints",
      );
      group(
        a,
        "pArrayGraphPoints",
        "AkRTPCGraphPoint",
        graph(r, +a.uNumPoints),
      );
      return a;
    }),
  );
  base(r, n);
  Object.assign(n, r.fields("eTrackType:u8:AkMusicTrackType"));
  if (n.eTrackType.label === "Switch") {
    const fade =
      "transitionTime:s32 eFadeCurve:u32:AkCurveInterpolation iFadeOffset:s32";
    n.SwitchParams = r.fields(
      "eGroupType:u8:AkGroupType uGroupID:id uDefaultSwitch:id numSwitchAssoc",
    );
    n.SwitchParams.arSwitchAssoc = r.list(+n.SwitchParams.numSwitchAssoc, () =>
      r.id(),
    );
    n.TransParams = {
      srcFadeParams: r.fields(fade),
      ...r.fields("eSyncType:u32:AkSyncType uCueFilterHash"),
      destFadeParams: r.fields(fade),
    };
  }
  Object.assign(n, r.fields("iLookAheadTime:s32"));
}
function music(r, n) {
  r.skip(1);
  base(r, n);
  children(r, n);
  n.AkMeterInfo = r.fields(
    "fGridPeriod:d64 fGridOffset:d64 fTempo:f32 uTimeSigNumBeatsBar:u8 uTimeSigBeatValue:u8 bMeterInfoFlag:u8",
  );
  group(
    n,
    "pStingers",
    "CAkStinger",
    r.list(r.u32(), () =>
      r.fields(
        "TriggerID:id SegmentID:id SyncPlayAt:u32:AkSyncType uCueFilterHash DontRepeatTime:s32 numSegmentLookAhead",
      ),
    ),
  );
}
function transitions(r, n) {
  const fade =
    "transitionTime:s32 eFadeCurve:u32:AkCurveInterpolation iFadeOffset:s32";
  group(
    n,
    "pRules",
    "AkMusicTransitionRule",
    r.list(r.u32(), () => {
      const o = {};
      for (const [count, key] of [
        ["uNumSrc", "srcID"],
        ["uNumDst", "dstID"],
      ]) {
        o[count] = String(r.u32());
        const ids = r.list(+o[count], () => r.id());
        if (ids.length) o[key] = singleton(ids);
      }
      o.AkMusicTransSrcRule = r.fields(
        fade + " eSyncType:u32:AkSyncType uCueFilterHash bPlayPostExit:u8",
      );
      o.AkMusicTransDstRule = r.fields(
        fade +
          " uCueFilterHash uJumpToID:id eJumpToType:u16:AkJumpToSelType eEntryType:u16:AkEntryType bPlayPreEntry:u8 bDestMatchSourceCueName:u8",
      );
      o.AllocTransObjectFlag = String(r.u8());
      if (+o.AllocTransObjectFlag) {
        o.AkMusicTransitionObject = {
          segmentID: r.id(),
          fadeInParams: r.fields(fade),
          fadeOutParams: r.fields(fade),
          ...r.fields("bPlayPreEntry:u8 bPlayPostExit:u8"),
        };
      }
      return o;
    }),
  );
}
function playlist(r, n, count, depth = 0) {
  if (depth > 128) throw Error("Unsupported playlist depth");
  const items = r.list(count, () => {
    const o = r.fields(
      "SegmentID:id playlistItemID:id NumChildren eRSType:id:RSType Loop:s16 LoopMin:s16 LoopMax:s16 Weight wAvoidRepeatCount:u16 bIsUsingWeight:u8 bIsShuffle:u8",
    );
    playlist(r, o, +o.NumChildren, depth + 1);
    return o;
  });
  group(n, "pPlayList", "AkMusicRanSeqPlaylistItem", items);
}
function switchTree(r, n) {
  r.skip(1);
  const depth = r.u32();
  if (depth > 128) throw Error("Unsupported switch tree depth");
  const args = r.list(depth, () => r.fields("ulGroup:id"));
  for (const arg of args)
    Object.assign(arg, r.fields("eGroupType:u8:AkGroupType"));
  group(n, "pArguments", "AkGameSync", args);
  const length = r.u32();
  r.skip(1);
  const start = r.pos,
    end = start + length;
  if (end > r.bytes.length) throw Error("Truncated switch tree");
  const maxNodes = Math.floor(length / 12);
  let expanded = 0;
  const active = new Set();
  function level(index, count, d) {
    if (active.has(index) || (expanded += count) > Math.max(maxNodes * 4, 1024))
      throw Error("Invalid switch tree");
    active.add(index);
    r.pos = start + index * 12;
    if (r.pos + count * 12 > end) throw Error("Truncated switch tree");
    const nodes = r.list(count, () => {
      const o = r.fields("key:id"),
        v = r.bytes.readUInt32LE(r.pos),
        i = v & 65535,
        c = v >>> 16;
      Object.assign(
        o,
        d === depth ||
          i === 0 ||
          c === 0 ||
          i + c > maxNodes
          ? r.fields("audioNodeId:id")
          : r.fields("children.uIdx:u16 children.uCount:u16"),
      );
      Object.assign(o, r.fields("uWeight:u16 uProbability:u16"));
      return o;
    });
    for (const o of nodes)
      if (+o["children.uCount"]) o.pNodes = level(+o["children.uIdx"], +o["children.uCount"], d + 1);
    active.delete(index);
    return { Node: singleton(nodes) };
  }
  n.AkDecisionTree = { pNodes: level(0, 1, 0) };
  r.pos = end;
}
const names = {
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
const actions = {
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
export function parseObject(type, bytes, bank) {
  const r = new Reader(bytes),
    id = r.id(),
    n = { type: "CAk" + names[type], bank };
  try {
    if (type === 3) {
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
    } else if (type === 4) {
      const ids = r.list(r.vari(), () => r.id());
      if (ids.length) n.actions = ids;
    } else if (type === 11) track(r, n);
    else if ([10, 12, 13].includes(type)) {
      music(r, n);
      if (type === 10) {
        n.fDuration = r.d64();
        group(
          n,
          "pArrayMarkers",
          "AkMusicMarkerWwise",
          r.list(r.u32(), () =>
            r.fields("id:id fPosition:d64 pMarkerName:str"),
          ),
        );
      } else {
        transitions(r, n);
        if (type === 12) switchTree(r, n);
        else {
          r.skip(4);
          playlist(r, n, 1);
          const collect = (o) => {
            for (const child of [].concat(o.AkMusicRanSeqPlaylistItem))
              if (child.pPlayList) {
                append(n, "pPlayList", child.pPlayList);
                collect(child.pPlayList);
              }
          };
          collect(n.pPlayList);
        }
      }
    } else if (type === 2) {
      source(r, n);
      base(r, n);
    } else if ([5, 6, 7, 9].includes(type)) {
      base(r, n);
      if (type === 5) {
        r.skip(22);
        Object.assign(n, r.fields("eMode:u8:AkContainerMode"));
        r.skip(1);
      }
      if (type === 6) r.skip(10);
      children(r, n);
      if (type === 5)
        group(
          n,
          "pItems",
          "AkPlaylistItem",
          r.list(r.u16(), () => r.fields("ulPlayID:id weight:s32")),
        );
      if (type === 9) {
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
    } else if (type === 14) {
      r.skip(1);
      if (r.u8() & 1) r.skip(20);
      r.skip(19);
      r.list(r.u8(), () => {
        r.skip(1);
        group(n, "pRTPCMgr", "AkRTPCGraphPoint", graph(r, r.u16()));
      });
      rtpc(r, n);
    } else if (type === 16 || type === 17) {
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
    } else if (!names[type]) return null;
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
// Init.bnk STMG: the project-wide defaults that drive runtime mixing.
export function parseSettings(bytes) {
  const r = new Reader(bytes),
    stateGroups = {},
    switchGroups = {},
    parameters = {};
  r.skip(10);
  r.list(r.u32(), () => {
    const id = r.id(),
      transitionMs = r.u32();
    stateGroups[id] = {
      transitionMs,
      transitions: r.list(r.u32(), () => [r.id(), r.id(), r.u32()]),
    };
  });
  // A switch group can follow a game parameter: each point names the switch
  // that takes over from that parameter value upwards.
  r.list(r.u32(), () => {
    const id = r.id(),
      parameter = r.id();
    r.skip(1);
    const points = r.list(r.u32(), () => {
      const point = [
        r.bytes.readFloatLE(r.pos),
        r.bytes.readUInt32LE(r.pos + 4),
      ];
      r.skip(12);
      return [point[0], String(point[1])];
    });
    if (points.length) switchGroups[id] = { parameter, points };
  });
  // A game parameter's default, then its interpolation: slew rate (units
  // per second) or filtering over time (seconds), rising and falling.
  const ramps = {};
  r.list(r.u32(), () => {
    const id = r.id();
    parameters[id] = r.bytes.readFloatLE(r.pos);
    const type = ["None", "SlewRate", "FilteringOverTime"][r.bytes.readUInt32LE(r.pos + 4)];
    if (type === "SlewRate" || type === "FilteringOverTime")
      ramps[id] = { type, up: r.bytes.readFloatLE(r.pos + 8), down: r.bytes.readFloatLE(r.pos + 12) };
    r.skip(17);
  });
  return { stateGroups, switchGroups, parameters, ...(Object.keys(ramps).length && { ramps }) };
}
export function scanBank(
  bytes,
  { onMedia, onObject, onChunk, onSettings, parseHierarchy } = {},
) {
  let index, data, dataEnd;
  for (let p = 0; p < bytes.length;) {
    if (p + 8 > bytes.length) throw Error("Invalid soundbank chunk");
    const tag = bytes.toString("ascii", p, p + 4),
      start = p + 8,
      end = start + bytes.readUInt32LE(p + 4);
    if (end > bytes.length) throw Error("Invalid soundbank chunk");
    onChunk?.({ tag, offset: start, length: end - start });
    if (tag === "BKHD" && (parseHierarchy || onSettings)) {
      if (end - start < 4) throw Error("Invalid soundbank header");
      if (bytes.readUInt32LE(start) !== 154)
        throw Error(
          "Unsupported Wwise bank version " + bytes.readUInt32LE(start),
        );
    }
    if (tag === "STMG" && onSettings)
      onSettings(parseSettings(bytes.subarray(start, end)));
    if (tag === "DIDX") index = bytes.subarray(start, end);
    if (tag === "DATA") [data, dataEnd] = [start, end];
    if (tag === "HIRC" && onObject) {
      if (end - start < 4) throw Error("Invalid HIRC chunk");
      for (let j = start + 4; j < end;) {
        if (j + 5 > end) throw Error("Invalid HIRC object size");
        const size = bytes.readUInt32LE(j + 1);
        if (size < 4 || j + 5 + size > end) throw Error("Invalid HIRC object size");
        onObject(bytes[j], bytes.subarray(j + 5, j + 5 + size), j + 5);
        j += 5 + size;
      }
    }
    p = end;
  }
  if (index && data && onMedia)
    for (let i = 0; i + 12 <= index.length; i += 12) {
      const start = data + index.readUInt32LE(i + 4),
        length = index.readUInt32LE(i + 8);
      if (start + length <= dataEnd)
        onMedia(String(index.readUInt32LE(i)), start, length);
    }
}
