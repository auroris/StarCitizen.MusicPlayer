// Voice records as the host gets them. The host has one continuous playback
// clock in samples; each seek or resume starts an "epoch" that maps
// timeline time onto it (playback = time + offset). Ids carry the epoch so
// a re-simulated voice never collides with an earlier instance of itself.
import { RATE } from "./music-engine.js";
import { before, startFrom } from "./music-engine-envelope.js";

// Playback that starts (or starts again) waits for the audio of what sounds
// first: the voices that start within this of the playhead.
export const SOON = RATE;

// Voices that started before the epoch resume part-way unless already ringing out.
// A Finish cuts playback at the chosen voice's exit cue:
// what would enter at or after its exit cue (pre-entry included) is left out
// and the piece keeps its natural envelope to its end.
export function present(voices, epoch, { cut = null, floor = 0 } = {}) {
  const out = [];
  for (const v of voices) {
    if (v.silent || v.start < floor) continue;
    if (cut && v.id !== cut.voice && v.entryAt >= cut.exitAt) continue;
    let r = cut && v.id === cut.voice ? natural(v) : v;
    if (r.start < epoch.from) {
      if (epoch.skip?.has(v.id)) continue;
      if (r.stopAt <= epoch.from) continue;
      r = clip(r, epoch.from);
    }
    out.push(shift(r, epoch));
  }
  return out;
}

// The piece as it sounds when nothing follows: no cut or fade at its exit.
export function natural(v) {
  if (v.stopAt >= v.endAt && v.fadeOutAt == null) return v;
  const points = before(v.points, v.fadeOutAt ?? v.exitAt);
  return { ...v, points: points.length ? points : [[v.start, 1, true]], stopAt: v.endAt };
}

export function clip(v, from) {
  const d = from - v.start;
  return {
    ...v,
    start: from,
    offset: v.offset + d,
    points: startFrom(v.points, from),
  };
}

export function shift(v, epoch) {
  const k = epoch.offset,
    move = ([t, g, j]) => [t + k, g, j];
  return {
    ...v,
    id: epoch.n + ":" + v.id,
    origin: v.origin + k,
    start: v.start + k,
    entryAt: v.entryAt + k,
    exitAt: v.exitAt + k,
    stopAt: v.stopAt + k,
    endAt: v.endAt + k,
    points: v.points.map(([t, g, j]) => [t + k, g, j]),
    ...(v.swaps && { swaps: v.swaps.map((s) => ({ ...s, at: s.at + k, heard: s.heard + k, out: s.out.map(move), in: s.in.map(move) })) }),
  };
}

// Where an envelope starts fading out to silence, or null.
export function fadeStart(points) {
  if (!points.length || points.at(-1)[1] !== 0 || points.at(-1)[2]) return null;
  for (let i = points.length - 1; i >= 0; i--) if (points[i][2]) return points[i][0];
  return null;
}
