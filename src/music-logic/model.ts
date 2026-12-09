// What Wwise's interactive music does with catalog data: event side effects,
// switch-container resolution, playlist order, segment cues and transition
// rules. Pure functions; no audio, no DOM. Listener and Star Citizen
// heuristics built on top of this live in music-advisor.ts.
import type { PlayableSegment } from "../../types/player.d.ts";
import type {
  ActionFields,
  Catalog,
  Clip,
  DecisionNode,
  GameSyncSettings,
  Id,
  Marker,
  OneOrMany,
  PlaylistItem,
  SegmentTrack,
  WwiseObject,
} from "../../types/catalog.d.ts";
import type { GameSync, Nodes } from "../audio/wwise.ts";
import { NONE, ancestors, groupValue, list, parameterValue } from "../audio/wwise.ts";


type Media = Catalog["media"];
type Settings = Partial<GameSyncSettings>;
export interface EventEffect {
  kind: "group" | "parameter" | "play" | "stop" | "trigger" | "seek";
  id: Id;
  delayMs: number;
  value?: number;
  transitionMs?: number;
  curve?: string;
  bypass?: boolean;
  reset?: boolean;
  offset?: boolean;
}
export type Branch = { child: Id; values: [Id, Id][] };
type FirstItem = Id | { item: Id };
interface PlaylistState { index?: number; pool?: number[]; history?: number[] }
export type PlaylistStates = Record<string, PlaylistState>;
export type Draw = (weights: number[], total: number, natural: number) => number;

export const SWITCH = "CAkMusicSwitchCntr",
  PLAYLIST = "CAkMusicRanSeqCntr",
  SEGMENT = "CAkMusicSegment",
  ENTRY = 43573010,
  EXIT = 1539036744;
export const MUSIC = new Set([SWITCH, PLAYLIST, SEGMENT]);

function prop(node: WwiseObject, label: string) {
  const found = list(node?.pProps)
    .flatMap((b) => list(b.AkPropBundle))
    .find((p) => p.pID?.label === label);
  return found ? Number(found.pValue) : undefined;
}

export function eventEffects(eventId: Id, nodes: Nodes) {
  const out: EventEffect[] = [];
  function visit(id: Id, delay: number, stack: Set<Id>) {
    const event = nodes[id];
    // A cycle only ends the branch that loops; the same event reached by two
    // routes still runs twice, as it would in game.
    if (event?.type !== "CAkEvent" || stack.has(id)) return;
    stack = new Set(stack).add(id);
    for (const actionId of event.actions ?? []) {
      const a = nodes[actionId],
        x = a?.action ?? {} as Partial<ActionFields>;
      if (!a) continue;
      const delayMs = delay + (prop(a, "DelayTime") || 0),
        fade = prop(a, "TransitionTime"),
        curve = x.eFadeCurve?.label,
        add = (kind: EventEffect["kind"], id: Id | undefined, value?: number) =>
          id != null &&
          out.push({
            delayMs,
            kind,
            id,
            ...(value !== undefined && { value }),
            ...(fade !== undefined && { transitionMs: fade }),
            ...(curve !== undefined && { curve }),
          });
      if (a.type === "CAkActionSetState")
        add("group", x.ulStateGroupID, x.ulTargetStateID);
      else if (a.type === "CAkActionSetSwitch")
        add("group", x.ulSwitchGroupID, x.ulSwitchStateID);
      else if (a.type === "CAkActionSetGameParameter" && x.idExt != null) {
        const meaning = x.eValueMeaning?.label;
        add(
          "parameter",
          x.idExt,
          x.base !== undefined && meaning !== "Default"
            ? Number(x.base)
            : undefined,
        );
        if (meaning === "Offset") out.at(-1)!.offset = true;
        if (meaning === "Default") out.at(-1)!.reset = true;
        // Skips the game parameter's own interpolation (slew or filtering).
        if (x.bBypassTransition) out.at(-1)!.bypass = true;
      } else if (a.type === "CAkActionPlay") add("play", x.idExt);
      else if (a.type === "CAkActionStop") add("stop", x.idExt);
      else if (a.type === "CAkActionTrigger") add("trigger", x.idExt);
      else if (a.type === "CAkActionSeek") add("seek", x.idExt);
      else if (a.type === "CAkActionPlayEvent" && x.idExt != null) visit(x.idExt, delayMs, stack);
    }
  }
  visit(eventId, 0, new Set());
  return out.sort((a, b) => a.delayMs - b.delayMs);
}

// `settings` is optional and only supplies defaults for offset changes.
export function applyEffects(sync: GameSync, effects: EventEffect[], settings?: Settings) {
  const groups = { ...sync?.groups },
    parameters = { ...sync?.parameters };
  for (const e of effects)
    if (e.kind === "group" && e.value != null) groups[e.id] = e.value;
    else if (e.kind === "parameter") {
      if (e.reset) delete parameters[e.id];
      else if (e.value !== undefined)
        parameters[e.id] = e.offset
          ? parameterValue(e.id, { parameters }, settings) + e.value
          : e.value;
    }
  return { ...sync, groups, parameters };
}

export const groupsOf = (node: WwiseObject | undefined) =>
  list(node?.pArguments?.AkGameSync).map((a) => a.ulGroup);
// Best-match search: the exact value first, then the "0" (any) branch, which
// is also where a dead-end exact branch backs off to.
export function branch(id: Id, nodes: Nodes, sync: GameSync, settings?: Settings) {
  const node = nodes[id],
    groups = groupsOf(node);
  function walk(x: DecisionNode, depth: number, values: [Id, Id][]): Branch | null {
    if (x.audioNodeId !== undefined) return { child: x.audioNodeId, values };
    if (!x.pNodes || depth >= groups.length) return null;
    const group = groups[depth],
      value = groupValue(group, sync, settings, NONE),
      options = list(x.pNodes.Node);
    const exact = options.find((o) => o.key === value),
      any = options.find((o) => o.key === 0);
    for (const o of exact === any ? [any] : [exact, any])
      if (o) {
        const found = walk(o, depth + 1, [...values, [group, o.key]]);
        if (found) return found;
      }
    return null;
  }
  const root = list(node?.AkDecisionTree?.pNodes?.Node)[0];
  return root ? walk(root, 0, []) : null;
}

export function resolve(containerId: Id, nodes: Nodes, sync: GameSync, settings?: Settings) {
  const path = [containerId],
    steps = [];
  let id = containerId;
  while (nodes[id]?.type === SWITCH) {
    const found = branch(id, nodes, sync, settings);
    steps.push({
      container: id,
      child: found?.child ?? null,
      values: found?.values ?? [],
    });
    if (!found || found.child === 0 || path.includes(found.child))
      return { target: null, path, steps };
    path.push((id = found.child));
  }
  const type = nodes[id]?.type;
  return {
    target: type === PLAYLIST || type === SEGMENT ? id : null,
    path,
    steps,
  };
}

const rootItem = (node: WwiseObject | undefined) =>
  list(list(node?.pPlayList)[0]?.AkMusicRanSeqPlaylistItem)[0];
const itemsOf = (item: PlaylistItem) =>
  list(item.pPlayList?.AkMusicRanSeqPlaylistItem);

function containsSegment(item: PlaylistItem | undefined, id: Id): boolean {
  return !!item && (item.SegmentID === id ||
    (item.SegmentID === 0 && itemsOf(item).some((child) => containsSegment(child, id))));
}
// `first`: a segment id, or {item: playlistItemID} (a jump to that item).
function leadsTo(item: PlaylistItem, first: FirstItem): boolean {
  if (typeof first !== "object") return containsSegment(item, first);
  return !!item && (item.playlistItemID === first.item ||
    (item.SegmentID === 0 && itemsOf(item).some((child) => leadsTo(child, first))));
}

export function playlistContains(node: WwiseObject | undefined, id: Id) {
  return containsSegment(rootItem(node), id);
}

export function playlistPieces(target: Id, nodes: Nodes) {
  if (nodes[target]?.type === SEGMENT) return [target];
  const ids = new Set<Id>();
  function visit(item: PlaylistItem | undefined) {
    if (!item) return;
    if (item.SegmentID !== 0) ids.add(item.SegmentID);
    else itemsOf(item).forEach(visit);
  }
  visit(rootItem(nodes[target]));
  return [...ids];
}

// A playlist's pieces in order: { next(), states() }. What a playlist has
// reached stays with it when its music is left and entered again: a Step
// group's position, a random group's avoid-repeat history and what is left
// of a shuffle. states() gives that as plain data, by group ("" the root,
// then child indices: "0/2"), {} when there is none; `initial` takes it up.
// `firstSegment` (a segment id, or {item: playlistItemID}) is where it
// starts: each group on the way picks the child that leads there, then the
// playlist goes on in its own order from that point.
export function createPlaylist(playlistId: Id, nodes: Nodes, random = Math.random, firstSegment?: FirstItem | null, chooseDraw?: Draw, initial?: PlaylistStates) {
  const root = rootItem(nodes[playlistId]),
    states = new Map<PlaylistItem, Required<PlaylistState>>(),
    known = new Map<PlaylistItem, boolean>(),
    paths = new Map([[root, ""]]);
  const kidsOf = (item: PlaylistItem) => {
    const kids = itemsOf(item),
      at = paths.get(item);
    kids.forEach((kid, i) => paths.has(kid) || paths.set(kid, (at ? at + "/" : "") + i));
    return kids;
  };
  const avoided = (item: PlaylistItem) => Number(item.wAvoidRepeatCount) || 0;
  const playable = (item: PlaylistItem): boolean => {
    if (!known.has(item))
      known.set(
        item,
        item.SegmentID !== 0 || itemsOf(item).some((c) => playable(c)),
      );
    return known.get(item)!;
  };
  const state = (item: PlaylistItem) => {
    if (!states.has(item)) {
      const had = initial?.[paths.get(item)!];
      states.set(item, { index: had?.index ?? 0, history: [...(had?.history ?? [])], pool: [...(had?.pool ?? [])] });
    }
    return states.get(item)!;
  };
  // Only what changes what comes next. A group not played this time keeps
  // what it had reached before.
  function reached() {
    const touched = new Set([...states.keys()].map((item) => paths.get(item)));
    const out = Object.fromEntries(Object.entries(initial ?? {}).filter(([path]) => !touched.has(path)).map(([path, s]) => [path, structuredClone(s)]));
    for (const [item, s] of states) {
      const kept: PlaylistState = {};
      if (item.eRSType?.label === "StepSequence" && s.index) kept.index = s.index;
      if (avoided(item) > 0 && s.history.length) kept.history = s.history.slice(-avoided(item));
      if (+item.bIsShuffle && s.pool.length) kept.pool = [...s.pool];
      if (Object.keys(kept).length) out[paths.get(item)!] = kept;
    }
    return out;
  }
  // LoopMin/LoopMax are offsets the loop count is randomised by.
  function loops(item: PlaylistItem) {
    let count = Number(item.Loop);
    if (!count) return Infinity;
    const low = Number(item.LoopMin) || 0,
      high = Number(item.LoopMax) || 0;
    if (low || high) count += low + Math.floor(random() * (high - low + 1));
    return Math.max(1, count);
  }
  function choose(item: PlaylistItem, kids: PlaylistItem[], forced = -1) {
    const s = state(item),
      shuffle = +item.bIsShuffle,
      all = kids.flatMap((k, i) => (playable(k) ? [i] : []));
    if (shuffle && !s.pool.length) s.pool = all;
    const options = shuffle ? s.pool : all,
      avoid = Math.min(avoided(item), all.length - 1),
      recent = avoid > 0 ? s.history.slice(-avoid) : [];
    let allowed = options.filter((i) => !recent.includes(i));
    if (!allowed.length) allowed = options;
    let weights = allowed.map((i) =>
      +item.bIsUsingWeight ? Math.max(0, Number(kids[i].Weight) || 0) : 1,
    );
    let total = weights.reduce((a, b) => a + b, 0);
    if (!(total > 0)) {
      weights = allowed.map(() => 1);
      total = allowed.length;
    }
    const natural = random();
    // A forced pick is no choice: it takes no substituted draw.
    const draw = chooseDraw && forced < 0 ? chooseDraw(weights, total, natural) : natural;
    let x = draw * total,
      pick = allowed.at(-1)!;
    for (let k = 0; k < allowed.length; k++)
      if ((x -= weights[k]) < 0) {
        pick = allowed[k];
        break;
      }
    if (forced >= 0) pick = forced;
    const keep = Math.max(avoid, 8);
    s.history = [...s.history.slice(-keep), pick];
    if (shuffle) s.pool = s.pool.filter((i) => i !== pick);
    return pick;
  }
  function* play(item: PlaylistItem | undefined): Generator<Id> {
    if (!item || !playable(item)) return;
    // Reached the item jumped to: it plays in its own order.
    if (typeof firstSegment === "object" && firstSegment?.item != null && item.playlistItemID === firstSegment.item) firstSegment = null;
    const times = loops(item);
    if (item.SegmentID !== 0) {
      firstSegment = null;
      for (let k = 0; k < times; k++) yield item.SegmentID;
      return;
    }
    const kids = kidsOf(item),
      type = item.eRSType?.label;
    for (let k = 0; k < times; k++) {
      const first = firstSegment == null ? -1 :
        kids.findIndex((child) => leadsTo(child, firstSegment!));
      if (type === "StepSequence") {
        const s = state(item);
        let i = first >= 0 ? first : s.index;
        while (!playable(kids[i % kids.length])) i++;
        s.index = (i + 1) % kids.length;
        yield* play(kids[i % kids.length]);
      } else if (type === "StepRandom") yield* play(kids[choose(item, kids, first)]);
      else if (type === "ContinuousRandom") {
        const count = kids.filter((c) => playable(c)).length;
        for (let j = 0; j < count; j++) yield* play(kids[choose(item, kids, j === 0 ? first : -1)]);
      } else for (let j = Math.max(first, 0); j < kids.length; j++) yield* play(kids[j]);
    }
  }
  const cursor = play(root);
  return { next: () => cursor.next().value ?? null, states: reached };
}

// True when no clip of a segment's `tracks` has audio: event cues (source
// "0"), media missing from `media` and media marked silent play nothing.
export function silentTracks(tracks: SegmentTrack[], media: Media) {
  return tracks.every((t) => t.clips.every((c) => c.sourceID === 0 || !media[c.sourceID] || media[c.sourceID].silent));
}

// Facts of a segment's tracks that the engine's host and the player share
// (src/music-logic/host/host.ts, src/audio/engine.ts), one implementation for both.
// The ids of a segment's switch tracks: those whose sub-track follows a
// switch group (SwitchParams), and may change while the piece plays.
export function switchTracks(segment: PlayableSegment | undefined, nodes: Nodes) {
  return (segment?.tracks ?? []).filter((t) => nodes?.[t.id]?.SwitchParams).map((t) => t.id);
}
// The sub-track a track plays for `takes` (track id → sub-track): the one
// named, else that of its first clip.
export function takeOf(track: SegmentTrack, takes?: Record<Id, number>) {
  return takes?.[track?.id] ?? track?.clips[0]?.trackID;
}
// The clips of one sub-track of a track that have audio, in order, each as
// { clip, index (among the track's clips), path (of its recording) }. A
// sub-track with none ("-1", or only cues or clips without media) plays
// nothing.
export function takeClips(track: SegmentTrack | undefined, take: number | undefined, media: Media) {
  const found: { clip: Clip; index: number; path: string }[] = [];
  (track?.clips ?? []).forEach((clip, index) => {
    const path = clip.trackID === take && (clip.audio || media?.[clip.sourceID]?.audio);
    if (path) found.push({ clip, index, path });
  });
  return found;
}
export const hasAudio = (track: SegmentTrack, take: number | undefined, media: Media) => takeClips(track, take, media).length > 0;

export function eventCues(segment?: PlayableSegment) {
  return (segment?.tracks ?? [])
    .flatMap((t) => t.clips)
    .filter((c) => c.sourceID === 0 && c.eventID)
    .map((c) => ({
      atMs: Math.max(0, Number(c.fPlayAt) + (Number(c.fBeginTrimOffset) || 0)),
      eventId: c.eventID,
    }))
    .sort((a, b) => a.atMs - b.atMs);
}

export function cues(segment?: PlayableSegment) {
  const rows = list(segment?.markers?.AkMusicMarkerWwise),
    at = (row: Marker) => Number(row.fPosition);
  const entry = rows.find((r) => r.id === ENTRY),
    exit = rows.find((r) => r.id === EXIT);
  return {
    entry: entry ? at(entry) : 0,
    exit: exit ? at(exit) : Number(segment?.durationMs) || 0,
    custom: rows
      .filter((r) => r.id !== ENTRY && r.id !== EXIT)
      .map((r) => ({ id: r.id, name: r.pMarkerName ?? "", atMs: at(r) }))
      .sort((a, b) => a.atMs - b.atMs),
  };
}

// The transition rule that applies from one object to another: the last
// matching rule on the nearest container both sit under. A null side is
// nothing (silence, rule id "0"), which sits in `owner`: the switch that
// chose nothing, or the root a lane starts from. "Any" (-1) matches it too.
export function transition(from: Id | null, to: Id | null, nodes: Nodes, owner?: Id) {
  const branch = (id: Id | null) => (id == null ? [0, ...ancestors(owner, nodes)] : ancestors(id, nodes));
  const src = branch(from),
    dst = branch(to);
  for (const id of src.filter((k) => k !== 0 && dst.includes(k))) {
    const rules = list(nodes[id].pRules?.AkMusicTransitionRule);
    const matches = (ids: OneOrMany<Id> | undefined, branch: Id[]) =>
      list(ids).some((i) => i === -1 || branch.includes(i));
    const rule = rules
      .slice()
      .reverse()
      .find((r) => matches(r.srcID, src) && matches(r.dstID, dst));
    if (!rule) continue;
    const a = rule.AkMusicTransSrcRule,
      b = rule.AkMusicTransDstRule;
    const sync = a.eSyncType?.label;
    return { rule, sync, a, b, container: id };
  }
  return null;
}
