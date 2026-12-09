// @ts-check
// Interactive-music structures: tracks, the shared music node prefix
// (meter and stingers), segment markers, transition rules, playlists and
// switch decision trees.
import { append, group, singleton } from "./bank-reader.js";
import { base, children, graph, source } from "./bank-blocks.js";
/** @import { Built, Reader } from "./bank-reader.js" */

const FADE =
  "transitionTime:s32 eFadeCurve:u32:AkCurveInterpolation iFadeOffset:s32";

/** @param {Reader} r @param {Built} n */
export function track(r, n) {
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
    n.SwitchParams = r.fields(
      "eGroupType:u8:AkGroupType uGroupID:id uDefaultSwitch:id numSwitchAssoc",
    );
    n.SwitchParams.arSwitchAssoc = r.list(+n.SwitchParams.numSwitchAssoc, () =>
      r.id(),
    );
    n.TransParams = {
      srcFadeParams: r.fields(FADE),
      ...r.fields("eSyncType:u32:AkSyncType uCueFilterHash"),
      destFadeParams: r.fields(FADE),
    };
  }
  Object.assign(n, r.fields("iLookAheadTime:s32"));
}
/** @param {Reader} r @param {Built} n */
export function music(r, n) {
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
// What follows the music prefix in a segment: its length and markers.
/** @param {Reader} r @param {Built} n */
export function segment(r, n) {
  n.fDuration = r.d64();
  group(
    n,
    "pArrayMarkers",
    "AkMusicMarkerWwise",
    r.list(r.u32(), () =>
      r.fields("id:id fPosition:d64 pMarkerName:str"),
    ),
  );
}
/** @param {Reader} r @param {Built} n */
export function transitions(r, n) {
  group(
    n,
    "pRules",
    "AkMusicTransitionRule",
    r.list(r.u32(), () => {
      /** @type {Built} */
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
        FADE + " eSyncType:u32:AkSyncType uCueFilterHash bPlayPostExit:u8",
      );
      o.AkMusicTransDstRule = r.fields(
        FADE +
          " uCueFilterHash uJumpToID:id eJumpToType:u16:AkJumpToSelType eEntryType:u16:AkEntryType bPlayPreEntry:u8 bDestMatchSourceCueName:u8",
      );
      o.AllocTransObjectFlag = String(r.u8());
      if (+o.AllocTransObjectFlag) {
        o.AkMusicTransitionObject = {
          segmentID: r.id(),
          fadeInParams: r.fields(FADE),
          fadeOutParams: r.fields(FADE),
          ...r.fields("bPlayPreEntry:u8 bPlayPostExit:u8"),
        };
      }
      return o;
    }),
  );
}
/** @param {Reader} r @param {Built} n @param {number} count */
export function playlist(r, n, count, depth = 0) {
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
// Appends every nested playlist level to the node's own pPlayList, after
// the root, as the same objects the tree holds.
/** @param {Built} n */
export function flattenPlaylist(n) {
  /** @param {Built} o */
  const collect = (o) => {
    for (const child of /** @type {Built[]} */ ([]).concat(o.AkMusicRanSeqPlaylistItem))
      if (child.pPlayList) {
        append(n, "pPlayList", child.pPlayList);
        collect(child.pPlayList);
      }
  };
  collect(n.pPlayList);
}
/** @param {Reader} r @param {Built} n */
export function switchTree(r, n) {
  // "Continue to play on Switch change": off, a change of one of the
  // container's groups starts its music again, even where it picks the same.
  n.bIsContinuePlayback = String(r.u8());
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
  /** @param {number} index @param {number} count @param {number} d @returns {{ Node: Built | Built[] }} */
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
