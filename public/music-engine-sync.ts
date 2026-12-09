// Where the music engine (public/music-engine.ts) lets music leave a piece
// and where it enters the next one. Pure over the catalog and plain voice
// windows {id, kind, segment, origin, entryAt, exitAt, stopAt}; the engine
// keeps thin methods that pass its lane state in.
import type { EngineVoice } from "./music-engine.ts";
import type { Catalog, destinationRule } from "./music-engine-catalog.ts";
import { cueHash } from "./music-engine-catalog.ts";

// The point a way of leaving {sync, filter} allows in one piece at or after
// `lo` (no later than its exit cue or stop), or null.
type Window = Pick<EngineVoice, "id" | "kind" | "segment" | "origin" | "entryAt" | "exitAt" | "stopAt">;
type Way = { sync: string; filter?: number | null };
type Cue = { name: string; at: number };
function pointIn(catalog: Catalog, item: Window, { sync, filter }: Way, lo: number, hi: number) {
  const s = catalog.segment(item.segment),
    barAt = item.origin + s.entry;
  const marks = s.marks.map((m) => ({ name: m.name, at: item.origin + m.at }));
  let at = null,
    cue = null;
  if (sync === "NextBeat" || sync === "NextBar" || sync === "NextGrid") at = catalog.gridPoint(item.segment, sync, barAt, lo);
  else if (sync === "NextMarker") {
    // Any cue; a name filter leaves only the custom cues it matches.
    const options = [
      ...(filter ? [] : [{ at: barAt, cue: null }, { at: item.exitAt, cue: null }]),
      ...marks.filter((m) => !filter || cueHash(m.name) === filter).map((m) => ({ at: m.at, cue: m })),
    ].filter((o) => o.at >= lo);
    const first = options.sort((x, y) => x.at - y.at || Number(!x.cue) - Number(!y.cue))[0];
    ((at = first?.at ?? null), (cue = first?.cue ?? null));
  } else if (sync === "EntryMarker") at = barAt >= lo ? barAt : null;
  else if (sync === "NextUserMarker") {
    cue = marks.find((m) => m.at >= lo && (!filter || cueHash(m.name) === filter)) ?? null;
    at = cue?.at ?? null;
  } else at = item.exitAt >= lo ? item.exitAt : null;
  return at != null && at <= hi ? { at, cue } : null;
}

// The first point at or after `earliest` where a way of leaving {sync,
// filter} lets the music leave: searched in `candidates` in order (bridges
// skipped). Without one, the lane's last piece ({cur, next}: the queued
// segment, else the current piece) ends where it stops (fallback), or the
// change happens at `earliest`. Returns {at, item, cue, fallback}.
export function syncPoint(catalog: Catalog, way: Way, earliest: number, candidates: (Window | null)[], { cur = null, next = null }: { cur?: Window | null; next?: Window | null } = {}) {
  if (way.sync === "Immediate") return { at: earliest, item: null, cue: null, fallback: false };
  for (const item of candidates) {
    if (!item || item.kind === "bridge") continue;
    const lo = Math.max(earliest, item.entryAt),
      hi = Math.min(item.exitAt, item.stopAt);
    if (lo > hi) continue;
    const found = pointIn(catalog, item, way, lo, hi);
    if (found) return { at: found.at, item: item.id, cue: found.cue, fallback: false };
  }
  const last = next?.kind === "segment" ? next : cur;
  if (last && Math.min(last.exitAt, last.stopAt) >= earliest)
    return { at: Math.min(last.exitAt, last.stopAt), item: last.id, cue: null, fallback: true };
  return { at: earliest, item: null, cue: null, fallback: true };
}

// Where a destination segment is entered, per the rule's destination side
// `b` (destinationRule): the segment position `at` that lands on the
// anchor, with the part before it (pre) or not. "Same time" needs the source
// voice and the boundary; "match source cue name" narrows a random cue to
// the source cue's name; "last exit time" reads lastExits (segment →
// position). A random cue draws from rng("m|root|key|dest"); count(what)
// reports what the engine counts. Returns {at, pre, mid, fallback}; mid: the
// piece is entered part-way (a last exit, the source's position, a drawn
// cue), so what comes before `at` is the piece itself, not a pre-entry.
export function entryPoint(catalog: Catalog, dest: number, b: ReturnType<typeof destinationRule>, { rng, root, key, lastExits = {}, source = null, boundary, cue = null, count = () => {} }: { rng: (key: string) => () => number; root: number; key?: number | string; lastExits?: Record<number, number>; source?: Pick<Window, "origin"> | null; boundary?: number; cue?: Cue | null; count?: (why: string) => void }) {
  const s = catalog.segment(dest),
    type = b.entry,
    custom = s.marks.filter((m) => m.at < s.exit);
  let at = s.entry,
    pre = b.preEntry,
    mid = false,
    fallback = false;
  if (type === "LastExitTime") {
    const position = lastExits[dest];
    if (position != null && position >= 0 && position < s.exit) ((at = position), (pre = false), (mid = true));
  } else if (type === "SameTime") {
    const position = source && boundary != null ? boundary - source.origin : null;
    if (position != null && position >= 0 && position < s.exit) ((at = position), (pre = false), (mid = true));
    else if (position != null) count("same time past exit");
  } else if (type === "RandomMarker" || type === "RandomUserMarker") {
    const named = b.matchCue && cue ? custom.filter((m) => m.name === cue.name) : [];
    const options = named.length
      ? named
      : [
          ...(type === "RandomMarker" ? [{ at: s.entry }] : []),
          ...custom.filter((m) => !b.filter || cueHash(m.name) === b.filter),
        ];
    if (options.length) {
      const random = rng("m|" + root + "|" + key + "|" + dest);
      at = options[Math.floor(random() * options.length)].at;
      pre = false;
      mid = true;
    } else count("random marker missing");
  } else if (type !== "EntryMarker") {
    fallback = true;
    count(type + " entry");
  }
  return { at, pre, mid, fallback };
}
