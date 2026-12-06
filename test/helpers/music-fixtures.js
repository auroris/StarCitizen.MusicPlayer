// A small interactive-music catalog shared by the music tests (copied from
// test/conductor.test.js so both describe the same world).
import { cueHash } from "../../public/music-engine-catalog.js";

export const ENTRY = "43573010",
  EXIT = "1539036744";
export const meter = {
  fGridPeriod: "1000.0",
  fGridOffset: "0.0",
  fTempo: "120.0",
  uTimeSigNumBeatsBar: "4",
  uTimeSigBeatValue: "4",
  bMeterInfoFlag: "1",
};

// A music switch container from rows of [key per group..., child].
export function sw(groups, rows, rules = []) {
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
      AkGameSync: groups.map(([ulGroup, label]) => ({ ulGroup, eGroupType: { label } })),
    },
    AkDecisionTree: { pNodes: { Node: { key: "0", pNodes: level(rows, 0) } } },
    pRules: { AkMusicTransitionRule: rules },
    AkMeterInfo: meter,
    children: [...new Set(rows.map((r) => r.at(-1)))],
  };
}
export const rule = (dst, sync, o = {}) => ({
  srcID: "-1",
  dstID: dst,
  AkMusicTransSrcRule: {
    transitionTime: String(o.fadeOut ?? 0),
    eFadeCurve: { label: "Linear" },
    iFadeOffset: "0",
    eSyncType: { label: sync },
    uCueFilterHash: o.filter ?? "0",
    bPlayPostExit: "1",
  },
  AkMusicTransDstRule: {
    transitionTime: String(o.fadeIn ?? 0),
    eFadeCurve: { label: "Linear" },
    iFadeOffset: "0",
    uCueFilterHash: "0",
    uJumpToID: "0",
    eJumpToType: { label: "StartOfPlaylist" },
    eEntryType: { label: o.entry ?? "EntryMarker" },
    bPlayPreEntry: "1",
    bDestMatchSourceCueName: "0",
  },
  AllocTransObjectFlag: "0",
});
export const action = (type, action, delay) => ({
  type,
  action,
  ...(delay && {
    pProps: { AkPropBundle: [{ pID: { label: "DelayTime" }, pValue: delay }] },
  }),
});
export const setState = (group, value, delay) =>
  action("CAkActionSetState", { ulStateGroupID: group, ulTargetStateID: value }, delay);

// MUSIC switches on G between playlists; CTRL is a silent logic controller
// on I whose High branch (ch1) sets G=B from an event cue. START plays both,
// sets G=A, I=Low and, five seconds later, H=X.
export function world() {
  const nodes = {},
    segments = new Map();
  function segment(id, ms, { entry = 0, exit = ms, marks = [], silent, events = [] } = {}) {
    nodes[id] = { type: "CAkMusicSegment", AkMeterInfo: meter };
    segments.set(id, {
      id,
      durationMs: ms,
      markers: {
        AkMusicMarkerWwise: [
          { id: ENTRY, fPosition: String(entry), pMarkerName: "" },
          { id: EXIT, fPosition: String(exit), pMarkerName: "" },
          ...marks.map(([name, at], i) => ({ id: id + "m" + i, fPosition: String(at), pMarkerName: name })),
        ],
      },
      tracks: [
        {
          id: "t" + id,
          clips: [
            {
              trackID: "0",
              sourceID: silent ? "s" : "m",
              eventID: "0",
              fPlayAt: "0",
              fBeginTrimOffset: "0",
              fEndTrimOffset: "0",
              fSrcDuration: String(ms),
            },
            ...events.map(([eventID, at]) => ({
              trackID: "0",
              sourceID: "0",
              eventID,
              fPlayAt: String(at),
              fBeginTrimOffset: "0",
            })),
          ],
        },
      ],
    });
  }
  const playlist = (id, items, loop = "0") => {
    nodes[id] = {
      type: "CAkMusicRanSeqCntr",
      AkMeterInfo: meter,
      children: [...new Set(items.map(([s]) => s))],
      pPlayList: [
        {
          AkMusicRanSeqPlaylistItem: {
            SegmentID: "0",
            eRSType: { label: "ContinuousSequence" },
            Loop: loop,
            pPlayList: {
              AkMusicRanSeqPlaylistItem: items.map(([SegmentID, Loop = "1"]) => ({
                SegmentID,
                eRSType: { label: "None" },
                Loop,
              })),
            },
          },
        },
      ],
    };
  };
  segment("a1", 9900, { entry: 1000, exit: 9000, marks: [["ToLower", 2500], ["ToHigher", 4000]] });
  segment("a2", 20000, { entry: 500, exit: 19500 });
  segment("f1", 10000, { exit: 6000 });
  segment("f2", 8000);
  segment("g1", 10000, { exit: 6000 });
  segment("b1", 8000);
  segment("c1", 8000, { entry: 500 });
  segment("d1", 8000);
  segment("cl", 4000, { silent: true, marks: [["ToHigher", 1000], ["ToHigher", 3000]] });
  segment("ch1", 3000, { silent: true, events: [["SET_B", 0]] });
  segment("ch2", 3000, { silent: true });
  for (const id of ["r1", "r2", "r3"]) segment(id, 4000);
  const takes = segments.get("r1").tracks[0];
  takes.trackType = { label: "Random" };
  takes.clips.push({ ...takes.clips[0], trackID: "1", sourceID: "m2" });
  const pick = (SegmentID) => ({ SegmentID, eRSType: { label: "None" }, Loop: "1" });
  nodes.PR = {
    type: "CAkMusicRanSeqCntr",
    AkMeterInfo: meter,
    children: ["r1", "r2", "r3"],
    pPlayList: [
      {
        AkMusicRanSeqPlaylistItem: {
          SegmentID: "0",
          eRSType: { label: "ContinuousSequence" },
          Loop: "0",
          pPlayList: {
            AkMusicRanSeqPlaylistItem: {
              SegmentID: "0",
              eRSType: { label: "StepRandom" },
              Loop: "1",
              pPlayList: { AkMusicRanSeqPlaylistItem: ["r1", "r2", "r3"].map(pick) },
            },
          },
        },
      },
    ],
  };
  playlist("PA", [["a1"], ["a2"]]);
  playlist("PF", [["f1"], ["f2"]]);
  playlist("PG", [["g1", "0"]]);
  playlist("PB", [["b1", "0"]]);
  playlist("PC", [["c1", "0"]]);
  playlist("PD", [["d1", "0"]]);
  playlist("PL", [["cl", "0"]]);
  playlist("PH", [["ch1"], ["ch2", "0"]]);
  nodes.MUSIC = sw(
    [["G", "State"]],
    [["A", "PA"], ["B", "PB"], ["C", "PC"], ["D", "PD"], ["R", "PR"], ["F", "PF"], ["K", "PG"]],
    [
      rule("PB", "NextBar"),
      rule("PC", "ExitMarker"),
      rule("PD", "NextUserMarker", { filter: cueHash("ToHigher") }),
    ],
  );
  nodes.CTRL = sw(
    [["I", "Switch"]],
    [["Low", "PL"], ["High", "PH"]],
    [rule("PH", "NextUserMarker", { filter: cueHash("tohigher") })],
  );
  for (const [id, n] of Object.entries(nodes)) for (const c of n.children ?? []) nodes[c].parent = [id];
  Object.assign(nodes, {
    START: { type: "CAkEvent", actions: ["p1", "p2", "s1", "s2", "s3"] },
    p1: action("CAkActionPlay", { idExt: "MUSIC" }),
    p2: action("CAkActionPlay", { idExt: "CTRL" }),
    s1: setState("G", "A"),
    s2: action("CAkActionSetSwitch", { ulSwitchGroupID: "I", ulSwitchStateID: "Low" }),
    s3: setState("H", "X", "5000"),
    SET_B: { type: "CAkEvent", actions: ["sb"] },
    sb: setState("G", "B"),
  });
  const settings = {
    stateGroups: { G: { transitionMs: 0 }, H: { transitionMs: 0 } },
    names: { G: "MUS_Situation", B: "MUS_Situation_Battle", I: "MUS_Intensity" },
  };
  return {
    nodes,
    segments,
    settings,
    media: { m: { audio: "m.ogg" }, m2: { audio: "m2.ogg" }, s: { silent: true } },
  };
}
