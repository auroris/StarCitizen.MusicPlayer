// Decisions the music host (public/music-host.js) makes, as plain functions
// over plain data: what to decode ahead, when a voice is placed, which loads
// are dropped, and the order and span of an offline render. No audio here.
import { RATE } from "./music-engine-catalog.js";

const num = (x) => Number(x) || 0;
const SLIVER = 0.01; // a voice with less than this left to play is not started

// The recordings a piece needs for the given takes, with their decoded size
// (32-bit float at `rate`), keyed by audio path.
export function recordings(segment, takes, media = {}, rate = 48000) {
  const found = new Map();
  for (const track of segment?.tracks ?? []) {
    const sub = takes?.[track.id] ?? track.clips[0]?.trackID;
    for (const clip of track.clips) {
      const info = media[clip.sourceID],
        path = clip.audio || info?.audio;
      if (clip.trackID !== sub || !path || info?.silent) continue;
      found.set(path, num(info?.durationSeconds) * rate * (num(info?.channels) || 2) * 4);
    }
  }
  return found;
}

// What to decode ahead: each piece's recordings (Maps from recordings()) in
// order, a piece skipped whole when it would overrun `limit` bytes. Returns
// the paths wanted, those still to decode (not pinned or decoding now) and
// the pinned ones no longer wanted.
export function warmPlan(needs, limit, { pinned = new Map(), current = null } = {}) {
  const wanted = new Map();
  let total = 0;
  for (const need of needs) {
    let extra = 0;
    for (const [path, bytes] of need) if (!wanted.has(path)) extra += bytes;
    if (total + extra > limit) continue;
    total += extra;
    for (const [path, bytes] of need) wanted.set(path, bytes);
  }
  return {
    wanted,
    queue: [...wanted.keys()].filter((p) => !pinned.has(p) && p !== current),
    drop: [...pinned.keys()].filter((p) => !wanted.has(p)),
  };
}

// When a voice is created, all in audio seconds: null while it starts more
// than `ahead` after `now` or when too little of it is left; otherwise its
// start and offset. A start the clock has passed moves to now + soonest,
// part-way in.
export function placement({ now, start, stop, offset, ahead, soonest }) {
  if (start - now > ahead) return null;
  if (start < now) {
    offset += now + soonest - start;
    start = now + soonest;
  }
  if (start >= stop - SLIVER) return null;
  return { start, offset };
}

// Load keys to drop: failed loads no listed voice uses, and the oldest unused
// beyond the `spare` most recent. `loads` iterates [key, { failed }] oldest
// first; `used` holds the keys listed voices need.
export function evictions(loads, used, spare) {
  const unused = [...loads].filter(([k]) => !used.has(k));
  const out = new Set(unused.filter(([, l]) => l?.failed).map(([k]) => k));
  for (const [key] of unused.slice(0, Math.max(0, unused.length - spare))) out.add(key);
  return [...out];
}

// The voices an offline render plays, by start, and its span in samples:
// from the earliest start (or 0) to at least one second.
export function renderSpan(voices) {
  const items = voices
    .filter((v) => v && !v.silent && v.stopAt > v.start)
    .sort((a, b) => a.start - b.start);
  const first = Math.min(0, ...items.map((v) => v.start)),
    end = Math.max(RATE, ...items.map((v) => v.stopAt)) - first;
  return { items, first, end };
}

// Render steps in order: { change } for each sync change, applied before any
// voice starting at or after it, and { voice } for each item (sorted by start).
export function renderSteps(items, syncChanges) {
  const changes = [...syncChanges].sort((a, b) => a.at - b.at),
    steps = [];
  let k = 0;
  for (const voice of items) {
    while (k < changes.length && changes[k].at <= voice.start) steps.push({ change: changes[k++] });
    steps.push({ voice });
  }
  while (k < changes.length) steps.push({ change: changes[k++] });
  return steps;
}

// The sync a rendered voice starts under: its own once past its entry, with
// the glides running at that point; otherwise the running one.
export function voiceSync(v, running) {
  return v.sync && v.start >= v.entryAt ? { ...v.sync, glides: running.glides } : running;
}

// The frames [start, stop) left after trimming digital silence shared by both
// channels at the edges; one frame is kept when the whole mix is silent.
export function trimSilence(left, right) {
  let start = 0;
  let stop = left.length;
  while (start < stop - 1 && left[start] === 0 && right[start] === 0) start++;
  while (stop > start + 1 && left[stop - 1] === 0 && right[stop - 1] === 0) stop--;
  return { start, stop };
}
