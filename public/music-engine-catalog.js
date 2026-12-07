// Static helpers for the music engine (public/music-engine.js): the time
// base, catalog lookups converted to integer samples once, playlist cursors,
// keyed random sources and gain envelopes. Nothing here holds runtime state.
import { createPlaylist, cues, eventCues, transition } from "./music-logic.js";
import { ancestors, glideValue, meterOf } from "./wwise.js";

export const RATE = 48000; // samples per second of engine time
export const fromMs = (ms) => Math.round((Number(ms) || 0) * (RATE / 1000));
export const fromSeconds = (s) => Math.round((Number(s) || 0) * RATE);
export const toSeconds = (t) => t / RATE;
export const toMs = (t) => (t * 1000) / RATE;

export const PLAYLIST = "CAkMusicRanSeqCntr",
  SEGMENT = "CAkMusicSegment",
  MUSIC = new Set(["CAkMusicSwitchCntr", PLAYLIST, SEGMENT]);
export const list = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

// Wwise names cues by the FNV-1 hash of their lower-case name.
export function cueHash(name) {
  let h = 2166136261;
  for (const byte of new TextEncoder().encode(String(name).toLowerCase()))
    h = (Math.imul(h, 16777619) ^ byte) >>> 0;
  return String(h);
}

// A random source of its own for every key, so a draw depends on where in
// the simulation it happens, never on how many draws came before.
export function keyed(seed, key) {
  let a = 2166136261 ^ seed;
  for (const ch of String(key)) a = Math.imul(a ^ ch.charCodeAt(0), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The first grid point at or after `lo`; points sit at first + round(k * unit)
// so every comparison is between integers.
export function nextGrid(unit, first, lo) {
  if (!(unit > 0) || !Number.isFinite(unit)) return lo;
  const at = (k) => first + Math.round(k * unit);
  let k = Math.ceil((lo - first) / unit);
  while (at(k - 1) >= lo) k--;
  while (at(k) < lo) k++;
  return at(k);
}

// Gain breakpoints [time, gain, jump]; a non-jump point ramps from the one before.
export function valueAt(points, t) {
  let value = 1;
  for (let i = 0; i < points.length; i++) {
    const [at, v, jump] = points[i];
    if (at > t) {
      if (!jump && i > 0) {
        const [a0] = points[i - 1];
        return value + ((v - value) * (t - a0)) / (at - a0 || 1);
      }
      return value;
    }
    value = v;
  }
  return value;
}
export function fadePoints(points, start, duration, from, to, curve, shape) {
  points.push([start, from, true]);
  if (!(duration > 0)) return void points.push([start, to, true]);
  const rising = to > from;
  for (let k = 1; k <= 16; k++) {
    const t = k / 16,
      f = rising ? shape(curve, t) : 1 - shape(curve, 1 - t);
    points.push([start + Math.round((duration * k) / 16), from + (to - from) * f, false]);
  }
}

export { glideValue };
// The first sample in (start, end] at which a glide reaches `level`, or null
// when it never does. Glides are monotonic, so a bisection finds it.
export function glideCrossing(g, level) {
  const above = (t) => glideValue(g, t) >= level,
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

export const fade = (p) => ({
  time: fromMs(p?.transitionTime),
  offset: fromMs(p?.iFadeOffset),
  curve: p?.eFadeCurve?.label ?? "Linear",
});
const hash = (x) => (+x ? String(x) : null);
export const sourceRule = (a) => ({
  ...fade(a),
  sync: a?.eSyncType?.label ?? "ExitMarker",
  postExit: !!+(a?.bPlayPostExit ?? 1),
  filter: hash(a?.uCueFilterHash),
});
export const destinationRule = (b) => ({
  ...fade(b),
  entry: b?.eEntryType?.label ?? "EntryMarker",
  preEntry: !!+(b?.bPlayPreEntry ?? 1),
  filter: hash(b?.uCueFilterHash),
  // The item id only counts for "Specific item"; "Last played segment" and
  // "Next segment" are not in the catalog's data and start the playlist.
  jumpType: b?.eJumpToType?.label ?? "SpecificItem",
  jump: (b?.eJumpToType?.label ?? "SpecificItem") === "SpecificItem" ? hash(b?.uJumpToID) : null,
  matchCue: !!+b?.bDestMatchSourceCueName,
});
export const PLAIN = { a: sourceRule({}), b: destinationRule({}) };

function findItem(item, id) {
  if (!item) return null;
  if (item.playlistItemID === id) return item;
  for (const kid of list([].concat(item.pPlayList ?? [])[0]?.AkMusicRanSeqPlaylistItem)) {
    const found = findItem(kid, id);
    if (found) return found;
  }
  return null;
}

// Catalog lookups, memoised. Shared by an engine and its forks.
export class Catalog {
  constructor({ nodes, segments, media = {}, settings = {} }) {
    Object.assign(this, { nodes, segments, media, settings });
    this.memo = { segment: new Map(), audible: new Map() };
  }
  has(id) {
    return id != null && this.segments.has(id);
  }
  // A segment in samples: entry/exit cues, length, custom markers, event cues.
  segment(id) {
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
        silent: (s?.tracks ?? []).every((t) =>
          t.clips.every(
            (c) => c.sourceID === "0" || !this.media[c.sourceID] || this.media[c.sourceID].silent,
          ),
        ),
      });
    }
    return memo.get(id);
  }
  silent(id) {
    return this.segment(id).silent;
  }
  // The values of a game parameter at which a switch group it drives changes.
  thresholds(parameter) {
    const memo = (this.memo.thresholds ??= new Map());
    if (!memo.has(parameter)) {
      const xs = Object.values(this.settings?.switchGroups ?? {})
        .filter((d) => d.parameter === parameter)
        .flatMap((d) => d.points.map(([x]) => x));
      memo.set(parameter, [...new Set(xs)].sort((a, b) => a - b));
    }
    return memo.get(parameter);
  }
  // True when some segment below `target` has audio.
  audible(target) {
    const memo = this.memo.audible;
    if (!memo.has(target)) {
      const seen = new Set(),
        walk = (id) => {
          if (seen.has(id)) return false;
          seen.add(id);
          if (this.segments.has(id)) return !this.silent(id);
          return (this.nodes[id]?.children ?? []).some(walk);
        };
      memo.set(target, walk(target));
    }
    return memo.get(target);
  }
  // The next beat, bar or grid point of a segment at or after `lo`.
  gridPoint(id, sync, barAt, lo) {
    const meter = meterOf(id, this.nodes),
      beat = (((60 / Number(meter?.fTempo)) * 4) / Number(meter?.uTimeSigBeatValue)) * RATE;
    let unit = 0,
      first = barAt;
    if (sync === "NextBeat") unit = beat;
    if (sync === "NextBar") unit = beat * Number(meter?.uTimeSigNumBeatsBar);
    if (sync === "NextGrid") {
      unit = (Number(meter?.fGridPeriod) * RATE) / 1000;
      first += fromMs(meter?.fGridOffset);
    }
    return nextGrid(unit, first, lo);
  }
  rule(from, to, owner) {
    return transition(from, to, this.nodes, owner);
  }
  stinger(segmentId, trigger) {
    return ancestors(segmentId, this.nodes)
      .flatMap((id) => list(this.nodes[id].pStingers?.CAkStinger))
      .find((s) => s.TriggerID === trigger);
  }
  // A playlist iterator for a cursor spec {target, jump, key, first}.
  playlist(spec, rng) {
    const { target, jump, key, first } = spec;
    if (this.nodes[target]?.type === SEGMENT) {
      let done = false;
      return { next: () => (done ? null : ((done = true), target)) };
    }
    const main = createPlaylist(target, this.nodes, rng(key), first ?? undefined);
    const item = jump && this.jumpItem(target, jump);
    if (!item) return main;
    const sub = createPlaylist(
      "jump",
      { jump: { type: PLAYLIST, pPlayList: [{ AkMusicRanSeqPlaylistItem: item }] } },
      rng(key + "|jump"),
    );
    return { next: () => sub.next() ?? main.next() };
  }
  jumpItem(target, jump) {
    const root = list([].concat(this.nodes[target]?.pPlayList ?? [])[0]?.AkMusicRanSeqPlaylistItem)[0];
    return findItem(root, jump);
  }
}
