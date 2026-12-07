// Static helpers for the music engine (public/music-engine.js): the time
// base, catalog lookups converted to integer samples once, playlist cursors,
// keyed random sources (gain envelopes: music-engine-envelope.js, re-exported
// here). Nothing here holds runtime state.
import { PLAYLIST, SEGMENT, createPlaylist, cues, eventCues, silentTracks, transition } from "./music-logic.js";
import { ancestors, glideValue, list, meterOf } from "./wwise.js";

export const RATE = 48000; // samples per second of engine time
export const fromMs = (ms) => Math.round((Number(ms) || 0) * (RATE / 1000));
export const fromSeconds = (s) => Math.round((Number(s) || 0) * RATE);
export const toSeconds = (t) => t / RATE;
export const toMs = (t) => (t * 1000) / RATE;

// Container types (music-logic.js) and list (wwise.js), re-exported for the engine.
export { MUSIC, PLAYLIST, SEGMENT } from "./music-logic.js";
export { list };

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

// Gain envelopes moved to music-engine-envelope.js; re-exported for old imports.
export { fadePoints, valueAt } from "./music-engine-envelope.js";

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
        silent: silentTracks(s?.tracks ?? [], this.media),
        lookAhead: this.lookAhead(s),
      });
    }
    return memo.get(id);
  }
  silent(id) {
    return this.segment(id).silent;
  }
  // The longest look-ahead time authored on a segment's tracks
  // (iLookAheadTime, on the track's object), in samples; null where none is.
  lookAhead(segment) {
    const times = (segment?.tracks ?? []).map((t) => this.nodes[t.id]?.iLookAheadTime).filter((ms) => ms != null && Number(ms) >= 0);
    return times.length ? fromMs(Math.max(...times.map(Number))) : null;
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
  // A playlist iterator for a cursor spec {target, jump, key, first,
  // states?}: { next(), states() }. states: what the playlist had reached
  // when the cursor was made (createPlaylist); the iterator's states() what
  // it has reached since.
  playlist(spec, rng, exploreDraw) {
    const { target, jump, key, first } = spec;
    if (this.nodes[target]?.type === SEGMENT) {
      let done = false;
      return { next: () => (done ? null : ((done = true), target)), states: () => ({}) };
    }
    // Only child-selection draws are substituted. Loop counts and later draws
    // still consume the same seeded stream when a cursor is reconstructed.
    function drawFrom(draws) {
      if (exploreDraw) return exploreDraw;
      if (!draws?.length) return undefined;
      let i = 0;
      return (_weights, _total, natural) => draws[i++] ?? natural;
    }
    const main = createPlaylist(target, this.nodes, rng(key), first ?? undefined, drawFrom(spec.draws), spec.states);
    const item = jump && this.jumpItem(target, jump);
    if (!item) return main;
    const sub = createPlaylist(
      "jump",
      { jump: { type: PLAYLIST, pPlayList: [{ AkMusicRanSeqPlaylistItem: item }] } },
      rng(key + "|jump"), undefined, drawFrom(spec.jumpDraws),
    );
    return { next: () => sub.next() ?? main.next(), states: main.states };
  }
  // Replay just the first yield, branching at the actual weighted chooser.
  // The midpoint of each positive interval is a reproducible legal draw.
  // `states`: what the playlist has reached (a Step group opens with its
  // next piece, an avoided repeat is no opening).
  openings(target, jump = null, states) {
    const memo = (this.memo.openings ??= new Map());
    const key = JSON.stringify([target, jump, states ?? null]);
    if (memo.has(key)) return memo.get(key);
    const pending = [[]], openings = new Map();
    while (pending.length) {
      const path = pending.pop();
      let i = 0;
      const draws = [];
      const choose = (weights, total) => {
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
    memo.set(key, openings);
    return openings;
  }
  fileChoices(from, target, states) {
    const files = new Map();
    for (const [probe, draws] of this.openings(target, null, states)) {
      const rule = this.rule(from, probe);
      const jump = rule && destinationRule(rule.b).jump;
      const openings = jump && this.jumpItem(target, jump) ? this.openings(target, jump, states) : [[probe, []]];
      for (const [segment, jumpDraws] of openings)
        if (!files.has(segment)) files.set(segment, { segment, probe, target, draws, jumpDraws });
    }
    const choices = [...files.values()];
    // A random draw with only one possible opening is no choice.
    return choices.length > 1 && choices.some(file => file.draws.length || file.jumpDraws.length) ? choices : [];
  }
  jumpItem(target, jump) {
    const root = list([].concat(this.nodes[target]?.pPlayList ?? [])[0]?.AkMusicRanSeqPlaylistItem)[0];
    return findItem(root, jump);
  }
}
