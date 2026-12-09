import type { PlaybackVoice } from "./music-session-voices.ts";
import type { GameSync, ParamPoint } from "../src/audio/wwise.ts";

type VoiceSwap = NonNullable<PlaybackVoice["swaps"]>[number];
// Decisions the music host (public/music-host.ts) makes, as plain functions
// over plain data: what of a voice's piece to keep decoded, when a voice is
// placed, what its switch tracks' swaps play, and the order and span of an
// offline render. No audio here.
import { RATE } from "./music-engine-catalog.ts";

const num = (x: unknown) => Number(x) || 0;
const SLIVER = 0.01; // a voice with less than this left to play is not started

// What a voice has still to sound, in seconds of its piece: from `at` (where
// it is now, counted back to a whole step so that the answer changes only now
// and then) until its stop. Times of the voice are in samples.
export function claimFrom(v: PlaybackVoice, at: number, step = 5) {
  return {
    at: Math.max(0, Math.floor(num(at) / step) * step),
    until: (num(v.offset) + num(v.stopAt) - num(v.start)) / RATE,
  };
}

// When a voice is created, all in audio seconds: null while it starts more
// than `ahead` after `now` or when too little of it is left; otherwise its
// start and offset. A start the clock has passed moves to now + soonest,
// part-way in.
export function placement({ now, start, stop, offset, ahead, soonest }: { now: number; start: number; stop: number; offset: number; ahead: number; soonest: number }) {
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
export function renderSpan(voices: PlaybackVoice[]) {
  const items = voices
    .filter(v => v && !v.silent && v.stopAt > v.start)
    .sort((a, b) => a.start - b.start);
  const first = Math.min(0, ...items.map(v => v.start)),
    end = Math.max(RATE, ...items.map(v => v.stopAt)) - first;
  return { items, first, end };
}

// The swaps of a voice (v.swaps), each with the stretch the sub-track it
// changes to then plays, in samples: from where its fade-in starts until the
// next swap on the same track has faded it out (Infinity when none does).
export function swapStretches(v: PlaybackVoice) {
  const swaps = v.swaps ?? [];
  return swaps.map((swap, i) => {
    const next = swaps.slice(i + 1).find(s => s.track === swap.track);
    return { swap, from: swap.in[0][0], until: next ? next.out.at(-1)![0] : Infinity };
  });
}

// A swap with its times moved by `time` (samples to audio seconds, say), as
// the player takes it: { track, take, at, heard, out, in }.
export function timedSwap(swap: VoiceSwap, time: (samples: number) => number) {
  const points = (ps: ParamPoint[]) => ps.map(([t, g, j]): ParamPoint => [time(t), g, j]);
  return { ...swap, at: time(swap.at), heard: time(swap.heard), out: points(swap.out), in: points(swap.in) };
}

// Render steps in order: { change } for each sync change, applied before any
// voice starting at or after it, and { voice } for each item (sorted by start).
export function renderSteps(items: PlaybackVoice[], syncChanges: { at: number; sync: GameSync }[]) {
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
export function voiceSync(v: PlaybackVoice, running: GameSync) {
  return v.sync && v.start >= v.entryAt ? { ...v.sync, glides: running.glides } : running;
}

// The frames [start, stop) left after trimming digital silence shared by both
// channels at the edges; one frame is kept when the whole mix is silent.
export function trimSilence(left: ArrayLike<number>, right: ArrayLike<number>) {
  let start = 0;
  let stop = left.length;
  while (start < stop - 1 && left[start] === 0 && right[start] === 0) start++;
  while (stop > start + 1 && left[stop - 1] === 0 && right[stop - 1] === 0) stop--;
  return { start, stop };
}
