import { playlistFollowers } from "../pathbuilder/followers.ts";
// Static helpers for the music engine (src/music-logic/engine/engine.ts): the time
// base, catalog lookups converted to integer samples once, playlist cursors,
// keyed random sources (gain envelopes: music-engine-envelope.ts, re-exported
// here). Nothing here holds runtime state.
import type { Catalog as CatalogData, Fade, GameSyncSettings, Media, PlaylistItem, Segment, TransitionRule } from "../../../types/catalog.d.ts";
import type { Glide, Nodes } from "../../audio/wwise.ts";
import type { Draw, PlaylistStates } from "../model.ts";
import { SEGMENT, createPlaylist, cues, eventCues, silentTracks, transition } from "../model.ts";
import { ancestors, glideValue, list, meterOf, meterUnit } from "../../audio/wwise.ts";

export const RATE = 48000; // samples per second of engine time
export const fromMs = (ms: number | undefined) => Math.round((Number(ms) || 0) * (RATE / 1000));
export const fromSeconds = (s: number) => Math.round((Number(s) || 0) * RATE);
export const toSeconds = (t: number) => t / RATE;
export const toMs = (t: number) => (t * 1000) / RATE;

// Container types (music-logic.ts) and list (wwise.ts), re-exported for the engine.
export { MUSIC, PLAYLIST, SEGMENT } from "../model.ts";
export { list };

// Wwise names cues by the FNV-1 hash of their lower-case name.
export function cueHash(name: string) {
  let h = 2166136261;
  for (const byte of new TextEncoder().encode(String(name).toLowerCase()))
    h = (Math.imul(h, 16777619) ^ byte) >>> 0;
  return h;
}

// A random source of its own for every key, so a draw depends on where in
// the simulation it happens, never on how many draws came before.
export function keyed(seed: number, key: string) {
  let a = 2166136261 ^ seed;
  for (const ch of String(key)) a = Math.imul(a ^ ch.charCodeAt(0), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The first grid point at or after `lo`, in samples; points sit at
// first + round(k * unit) so every comparison is between integers (wwise.ts
// syncTime is the same search in seconds on the audio clock, unrounded).
export function nextGrid(unit: number, first: number, lo: number) {
  if (!(unit > 0) || !Number.isFinite(unit)) return lo;
  const at = (k: number) => first + Math.round(k * unit);
  let k = Math.ceil((lo - first) / unit);
  while (at(k - 1) >= lo) k--;
  while (at(k) < lo) k++;
  return at(k);
}

// Gain envelopes moved to music-engine-envelope.ts; re-exported for old imports.
export { fadePoints, valueAt } from "./envelope.ts";

export { glideValue };
// The first sample in (start, end] at which a glide reaches `level`, or null
// when it never does. Glides are monotonic, so a bisection finds it.
export function glideCrossing(g: Glide, level: number) {
  const above = (t: number) => glideValue(g, t) >= level,
    side = above(g.start);
  if (above(g.end) === side) return null;
  let lo = g.start,
    hi = g.end;
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (mid === lo || mid === hi) break;
    if (above(mid) === side) lo = mid;
    else hi = mid;
  }
  return hi;
}

export const fade = (p?: Partial<Fade>) => ({
  time: fromMs(p?.transitionTime),
  offset: fromMs(p?.iFadeOffset),
  curve: p?.eFadeCurve?.label ?? "Linear",
});
const hash = (x: number | undefined) => (x || null);
export const sourceRule = (a?: Partial<TransitionRule["AkMusicTransSrcRule"]>) => ({
  ...fade(a),
  sync: a?.eSyncType?.label ?? "ExitMarker",
  postExit: !!+(a?.bPlayPostExit ?? 1),
  filter: hash(a?.uCueFilterHash),
});
export const destinationRule = (b?: Partial<TransitionRule["AkMusicTransDstRule"]>) => ({
  ...fade(b),
  entry: b?.eEntryType?.label ?? "EntryMarker",
  preEntry: !!+(b?.bPlayPreEntry ?? 1),
  filter: hash(b?.uCueFilterHash),
  // The item id only counts for "Specific item"; "Last played segment" and
  // "Next segment" are not in the catalog's data and start the playlist.
  jumpType: b?.eJumpToType?.label ?? "SpecificItem",
  jump: (b?.eJumpToType?.label ?? "SpecificItem") === "SpecificItem" ? hash(b?.uJumpToID) : null,
  matchCue: !!b?.bDestMatchSourceCueName,
});
export const PLAIN = { a: sourceRule({}), b: destinationRule({}) };

function findItem(item: PlaylistItem | undefined, id: number): PlaylistItem | null {
  if (!item) return null;
  if (item.playlistItemID === id) return item;
  for (const kid of list(item.pPlayList?.AkMusicRanSeqPlaylistItem)) {
    const found = findItem(kid, id);
    if (found) return found;
  }
  return null;
}

// Catalog lookups, memoised. Shared by an engine and its forks.
export type PlaylistSpec = { target: number; jump?: number | null; first?: number | null; key?: string; forced?: Record<number, number>; draws?: number[]; jumpDraws?: number[]; states?: PlaylistStates };
type Timing = { id: number; length: number; entry: number; exit: number; marks: {name: string; at: number}[]; events: {event: number; at: number}[]; silent: boolean; lookAhead: number | null };
type Memo = { segment: Map<number, Timing>; audible: Map<number, boolean>; thresholds?: Map<number | string, number[]>; openings?: Map<string, Map<number, number[]>> };
export class Catalog {
  nodes: Nodes;
  segments: Map<number, Segment>;
  media: CatalogData["media"];
  settings: Partial<GameSyncSettings>;
  memo: Memo;

  constructor({ nodes = {}, segments = new Map(), media = {}, settings = {} }: { nodes?: Nodes; segments?: Map<number, Segment>; media?: Record<number, Media>; settings?: Partial<GameSyncSettings> }) {
    this.nodes = nodes;
    this.segments = segments;
    this.media = media;
    this.settings = settings;
    this.memo = { segment: new Map(), audible: new Map() };
  }
  has(id: number | null | undefined): id is number {
    return id != null && this.segments.has(id);
  }
  // A segment in samples: entry/exit cues, length, custom markers, event cues.
  segment(id: number) {
    const memo = this.memo.segment;
    if (!memo.has(id)) {
      const s = this.segments.get(id),
        c = cues(s);
      memo.set(id, {
        id,
        length: fromMs(s?.durationMs),
        entry: fromMs(c.entry),
        exit: fromMs(c.exit),
        marks: c.custom.map((m) => ({ name: m.name, at: fromMs(m.atMs) })),
        events: eventCues(s).map((q) => ({ at: fromMs(q.atMs), event: q.eventId })),
        silent: silentTracks(s?.tracks ?? [], this.media),
        lookAhead: this.lookAhead(s),
      });
    }
    return memo.get(id)!;
  }
  silent(id: number) {
    return this.segment(id).silent;
  }
  // The longest look-ahead time authored on a segment's tracks
  // (iLookAheadTime, on the track's object), in samples; null where none is.
  lookAhead(segment: Segment | undefined) {
    const times = (segment?.tracks ?? []).map((t) => this.nodes[t.id]?.iLookAheadTime).filter((ms) => ms != null && Number(ms) >= 0);
    return times.length ? fromMs(Math.max(...times.map(Number))) : null;
  }
  // The values of a game parameter at which a switch group it drives changes.
  thresholds(parameter: number | string) {
    const memo = (this.memo.thresholds ??= new Map());
    if (!memo.has(parameter)) {
      const xs = Object.values(this.settings?.switchGroups ?? {})
        .filter((d) => String(d.parameter) === String(parameter))
        .flatMap((d) => d.points.map(([x]) => x));
      memo.set(parameter, [...new Set(xs)].sort((a, b) => a - b));
    }
    return memo.get(parameter)!;
  }
  // True when some segment below `target` has audio.
  audible(target: number) {
    const memo = this.memo.audible;
    if (!memo.has(target)) {
      const seen = new Set<number>(),
        walk = (id: number): boolean => {
          if (seen.has(id)) return false;
          seen.add(id);
          if (this.segments.has(id)) return !this.silent(id);
          return (this.nodes[id]?.children ?? []).some(walk);
        };
      memo.set(target, walk(target));
    }
    return memo.get(target)!;
  }
  // The next beat, bar or grid point of a segment at or after `lo`, all in
  // samples (`barAt`: where its entry cue lands); the grid offset is rounded
  // to a sample like every authored time.
  gridPoint(id: number | undefined, sync: string, barAt: number, lo: number) {
    const meter = meterOf(id, this.nodes),
      first = sync === "NextGrid" ? barAt + fromMs(meter?.fGridOffset) : barAt;
    return nextGrid(meterUnit(sync, meter, RATE), first, lo);
  }
  rule(from: number | null, to: number | null, owner?: number) {
    return transition(from, to, this.nodes, owner);
  }
  stinger(segmentId: number | undefined, trigger: number) {
    return ancestors(segmentId, this.nodes)
      .flatMap((id) => list(this.nodes[id].pStingers?.CAkStinger))
      .find((s) => s.TriggerID === trigger);
  }
  // A playlist iterator for a cursor spec {target, jump, key, first,
  // states?}: { next(), states() }. states: what the playlist had reached
  // when the cursor was made (createPlaylist); the iterator's states() what
  // it has reached since.
  playlist(spec: PlaylistSpec, rng: (key: string) => () => number, exploreDraw?: Draw) {
    const { target, jump, key, first } = spec;
    if (this.nodes[target]?.type === SEGMENT) {
      let done = false;
      return { next: () => (done ? null : ((done = true), target)), states: () => ({}) };
    }
    // Only child-selection draws are substituted. Loop counts and later draws
    // still consume the same seeded stream when a cursor is reconstructed.
    function drawFrom(draws?: number[]): Draw | undefined {
      if (!exploreDraw && !draws?.length && !spec.forced) return undefined;
      let ordinal = 0;
      return (weights, total, natural) => {
        const i = ordinal++;
        const value = spec.forced?.[i] ?? draws?.[i] ?? natural;
        return exploreDraw ? exploreDraw(weights, total, value) : value;
      };
    }
    // A jump to an item starts the playlist there and it goes on from it,
    // as if it had played up to that item; its draws are the jump's.
    const item = jump && this.jumpItem(target, jump);
    return createPlaylist(target, this.nodes, rng(key ?? ""), item && jump != null ? { item: jump } : (first ?? undefined), drawFrom(item ? spec.jumpDraws : spec.draws), spec.states);
  }
  // Replay just the first yield, branching at the actual weighted chooser.
  // The midpoint of each positive interval is a reproducible legal draw.
  // `states`: what the playlist has reached (a Step group opens with its
  // next piece, an avoided repeat is no opening).
  openings(target: number, jump: number | null = null, states?: PlaylistStates) {
    const memo = (this.memo.openings ??= new Map());
    const key = JSON.stringify([target, jump, states ?? null]);
    if (memo.has(key)) return memo.get(key)!;
    const pending: number[][] = [[]], openings = new Map<number, number[]>();
    while (pending.length) {
      const path = pending.pop()!;
      let i = 0;
      const draws: number[] = [];
      const choose = (weights: number[], total: number) => {
        const k = i++;
        if (k < path.length) return path[k];
        let start = 0;
        const candidates = [];
        for (const weight of weights) {
          if (weight > 0) candidates.push((start + weight / 2) / total);
          start += weight;
        }
        for (const value of candidates.slice(1).reverse()) pending.push([...path, ...draws, value]);
        draws.push(candidates[0]);
        return candidates[0];
      };
      const segment = this.playlist({ target, jump, states }, () => () => 0, choose).next();
      if (this.has(segment) && !openings.has(segment)) openings.set(segment, [...path, ...draws]);
    }
    if (memo.size >= 256) memo.delete(memo.keys().next().value!);
    memo.set(key, openings);
    return openings;
  }
  successors(spec: PlaylistSpec, count: number, rng: (key: string) => () => number) {
    const found = new Map<number, Record<number, number>>();
    const pending: number[][] = [[]];
    while (pending.length) {
      const path = pending.pop()!, forced: Record<number, number> = {};
      let ordinal = 0, exploring = false, depth = 0;
      const iterator = this.playlist(spec, rng, (weights, total, natural) => {
        const i = ordinal++;
        if (!exploring) return natural;
        const d = depth++;
        if (d < path.length) return forced[i] = path[d];
        const draws: number[] = [];
        let sum = 0;
        for (const weight of weights) {
          if (weight > 0) draws.push((sum + weight / 2) / total);
          sum += weight;
        }
        for (const other of draws.slice(1)) pending.push([...Object.values(forced), other]);
        return forced[i] = draws[0];
      });
      for (let n = 0; n < count; n++) if (iterator.next() == null) return found;
      exploring = true;
      const id = iterator.next();
      if (id != null && !found.has(id)) found.set(id, forced);
    }
    return found;
  }
  destinationOpenings(from: number, target: number, states?: PlaylistStates) {
    const files = new Map<number, { segment: number; probe: number; target: number; draws: number[]; jumpDraws: number[] }>();
    for (const [probe, draws] of this.openings(target, null, states)) {
      const rule = this.rule(from, probe);
      const jump = rule && destinationRule(rule.b).jump;
      const openings: Iterable<[number, number[]]> = jump && this.jumpItem(target, jump) ? this.openings(target, jump, states) : [[probe, []]];
      for (const [segment, jumpDraws] of openings)
        if (!files.has(segment)) files.set(segment, { segment, probe, target, draws, jumpDraws });
    }
    return [...files.values()];
  }
  fileChoices(from: number, target: number, states?: PlaylistStates) {
    const choices = this.destinationOpenings(from,target,states);
    // A random draw with only one possible opening is no choice.
    return choices.length > 1 && choices.some(file => file.draws.length || file.jumpDraws.length) ? choices : [];
  }
  private followerTables = new Map<number, ReturnType<typeof playlistFollowers>>();
  followers(target: number) {
    let table = this.followerTables.get(target);
    if (!table) {
      const root = list(list(this.nodes[target]?.pPlayList)[0]?.AkMusicRanSeqPlaylistItem)[0];
      table = playlistFollowers(root, id => this.silent(id) ? this.segment(id).length : null);
      this.followerTables.set(target, table);
    }
    return table;
  }
  jumpItem(target: number, jump: number) {
    const root = list(list(this.nodes[target]?.pPlayList)[0]?.AkMusicRanSeqPlaylistItem)[0];
    return findItem(root, jump);
  }
}
