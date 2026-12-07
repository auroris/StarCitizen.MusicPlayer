// Decisions the music host (public/music-host.js) makes, as plain functions
// over plain data: what of a voice's piece to keep decoded, when a voice is
// placed, and the order and span of an offline render. No audio here.
import { RATE } from "./music-engine-catalog.js";

const num = (x) => Number(x) || 0;
const SLIVER = 0.01; // a voice with less than this left to play is not started

// What a voice has still to sound, in seconds of its piece: from `at` (where
// it is now, counted back to a whole step so that the answer changes only now
// and then) until its stop. Times of the voice are in samples.
export function claimFrom(v, at, step = 5) {
  return {
    at: Math.max(0, Math.floor(num(at) / step) * step),
    until: (num(v.offset) + num(v.stopAt) - num(v.start)) / RATE,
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

// The player voices one engine voice is played as. A piece without switch
// tracks is one voice, all its tracks. Each switch track (`switched`: their
// ids) plays apart from the rest, so its sub-track can change while the
// piece goes on: one part per sub-track it plays, in turn (v.swaps), with
// the gain that fades it in and out.
//   { key, takes, tracks: null | { except } | { only }, start, offset,
//     gain: points | null, until, track?, take? }  times in samples
export function voiceParts(v, switched = []) {
  const whole = { key: "", takes: v.takes ?? {}, tracks: null, start: v.start, offset: v.offset, gain: null, until: Infinity };
  if (!switched.length) return [whole];
  const parts = [{ ...whole, tracks: { except: switched } }];
  for (const track of switched) {
    const swaps = (v.swaps ?? []).filter((s) => s.track === track);
    let take = v.takes?.[track],
      from = v.start,
      fadeIn = [],
      key = track;
    for (let i = 0; ; i++) {
      const next = swaps[i],
        until = next ? next.out.at(-1)[0] : Infinity;
      if (until > v.start && from < v.stopAt) {
        const start = Math.max(from, v.start),
          gain = [...fadeIn, ...(next ? next.out : [])];
        parts.push({ key, takes: { ...v.takes, [track]: take }, tracks: { only: [track] }, track, take, start, offset: v.offset + start - v.start, gain: gain.length ? gain : null, until });
      }
      if (!next) break;
      take = next.take;
      from = next.in[0][0];
      fadeIn = next.in;
      key = track + "@" + next.at;
    }
  }
  return parts;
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
