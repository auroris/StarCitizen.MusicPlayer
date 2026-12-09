import type { GameSync } from "./wwise.ts";
import type { GameSyncSettings, Catalog } from "../../types/catalog.d.ts";
import type { MixContext, Mix, Voice } from "../../types/player.d.ts";
import type { timing } from "./engine-levels.ts";

type Timing = ReturnType<typeof timing>;
export type GainPoint = [number, number, boolean];
export interface Swap { track: number; take: number; in: GainPoint[]; out: GainPoint[] }

// Decisions the Web Audio Player (src/audio/engine.ts) makes, as plain functions
// over plain data: where a clip plays within a voice, which sub-track a
// switch track plays when, what of its recording that takes, the gains objects take
// while game parameters glide, how a game sync change moves an object's
// faders, and a layer's static gain. No audio nodes here.
import {
  PROPERTIES,
  amplitude,
  groupDb,
  meterOf,
  parameterDb,
  propertyValue,
  syncAt,
  syncChange,
  syncTime,
} from "./wwise.ts";

// Wwise stores static voice volume in dB (Volume plus MakeUpGain, an
// object's own setting); runtime RTPCs may change it in game.
export const authoredDb = (id: number, nodes: Catalog['objects']) =>
  propertyValue(id, nodes, PROPERTIES.volume, { parts: ["own"] });

// Where clip `c` (from timing()) plays in a voice started `offset` seconds
// into a piece `pieceSeconds` long, from a recording `duration` seconds long:
// `at` seconds after the voice starts, from `startPos` in the recording, for
// `len` seconds (nothing when len <= 0). A clip stretched past either end of
// its recording `repeats` it, looping over the first `span` seconds; `skip`
// is how much of the clip the offset passed.
export function clipWindow(c: Timing, offset: number, duration: number, pieceSeconds: number) {
  const skip = Math.max(0, offset - c.at),
    pos = c.offset + skip;
  const span = Math.min(duration, c.source || duration),
    repeats =
      span > 0 &&
      c.source > 0 &&
      (c.offset < -0.001 || c.offset + c.length > c.source + 0.01);
  const startPos = repeats ? ((pos % span) + span) % span : Math.max(0, pos);
  const len = Math.min(
    c.length - skip,
    repeats ? Infinity : duration - startPos,
    pieceSeconds - Math.max(offset, c.at),
  );
  return { at: Math.max(0, c.at - offset), skip, startPos, len, repeats, span };
}

// As clipWindow, for a clip that plays only from `from` to `until` seconds
// after the voice starts (a sub-track of a switch track, between swaps):
// `at` still counts from the voice's start, `len` ends at `until`.
export function stretchWindow(c: Timing, offset: number, duration: number, pieceSeconds: number, from = 0, until = Infinity) {
  const w = clipWindow(c, offset + from, duration, pieceSeconds),
    at = w.at + from;
  return { ...w, at, len: Math.min(w.len, until - at) };
}

// The stretches a switch track plays in a voice from `start` to `end`, one
// sub-track each, in turn: `take` from the start, then each of `swaps` (the
// track's own [{ take, out, in }], in order, gain points [time, gain, jump]
// on the voice's clock). A stretch runs from where its sub-track's fade-in
// starts (the voice's start for the first) until the next swap's fade-out
// ends, its gain the points of both: [{ take, from, until, gain }]. What is
// over before the start or begins after the end is left out.
export function takeStretches(take: number, swaps: Swap[], start: number, end = Infinity) {
  const stretches = [];
  let from = start,
    fadeIn: GainPoint[] = [];
  for (let i = 0; ; i++) {
    const next = swaps[i],
      until = next ? next.out.at(-1)![0] : Infinity;
    if (until > start && from < end) stretches.push({ take, from: Math.max(from, start), until, gain: [...fadeIn, ...(next ? next.out : [])] });
    if (!next) return stretches;
    take = next.take;
    from = next.in[0][0];
    fadeIn = next.in;
  }
}

// The stretch of its recording a clip window `w` (from clipWindow) plays in
// one go from `cursor` frames into the window, at `rate` frames a second:
// { from, frames }, up to where a repeating clip goes round again. Null once
// the window is played out.
export function clipRun(w: ReturnType<typeof clipWindow>, rate: number, cursor: number) {
  const length = Math.round(w.len * rate);
  if (!(cursor < length)) return null;
  const start = Math.round(w.startPos * rate);
  if (!w.repeats) return { from: start + cursor, frames: length - cursor };
  const span = Math.max(1, Math.round(w.span * rate)),
    from = (start + cursor) % span;
  return { from, frames: Math.min(length - cursor, span - from) };
}

// What clip `c` needs of its recording (`duration` seconds long) in a piece
// `pieceSeconds` long, as seconds of the recording: { from, to, first }, with
// `first` what sounds at `at` seconds into the piece. With `ahead`, only
// what sounds from `at` up to `until`; null when that is nothing.
export function clipNeed(c: Timing, duration: number, pieceSeconds: number, at = 0, until = pieceSeconds, ahead = false) {
  const here = clipWindow(c, at, duration, ahead ? Math.min(pieceSeconds, until) : pieceSeconds),
    w = ahead ? here : clipWindow(c, 0, duration, pieceSeconds);
  if (!(w.len > 0)) return null;
  const first = here.len > 0 ? here.startPos : w.startPos;
  return w.repeats ? { from: 0, to: w.span, first } : { from: w.startPos, to: w.startPos + w.len, first };
}

// The gain of object `id` from `now` while game parameters glide
// (sync.glides, times in context seconds), as [time, gain] points; null
// when no glide moves it.
export function glidePoints(id: number, nodes: Catalog['objects'], settings: GameSyncSettings, sync: GameSync, now: number, pieces = 16) {
  const glides = Object.values(sync?.glides ?? {}),
    until = Math.max(now, ...glides.map((g) => g.end));
  if (until <= now) return null;
  const points: [number,number][] = [];
  for (let k = 0; k <= pieces; k++) {
    const t = now + ((until - now) * k) / pieces;
    points.push([t, amplitude(parameterDb(id, nodes, syncAt(sync, t), settings))]);
  }
  return points.some(([, g]) => g !== points[0][1]) ? points : null;
}

// How a change of game sync from `before` to `next` at `now` moves object
// `id`'s faders on a voice of piece `voiceId` whose entry cue sounds at
// `origin` (context seconds). `state` says the object has a state fader of
// its own. Returns moves in order, each for fader "state" or "volume":
// { gain, start, seconds } to set (a state move waits for its group's sync
// point), or { path } to follow a glide.
export function syncMoves({
  id,
  voiceId,
  nodes,
  settings,
  before,
  next,
  now,
  origin,
  state,
  glidePath = (key, sync, t) => glidePoints(key, nodes, settings, sync, t),
}: MixContext & { id: number; voiceId: number | string; before: GameSync; next: GameSync; origin: number; state: boolean; glidePath?: (id: number, sync: GameSync, at: number) => [number, number][] | null }) {
  const moves: ({ fader: "volume"; path: [number, number][] } |
    { fader: "volume" | "state"; gain: number; start: number; seconds: number })[] = [];
  const move = (fader: "volume" | "state", change: { db: number; wait: string; seconds: number } | null) => {
    if (change)
      moves.push({
        fader,
        gain: amplitude(change.db),
        start: syncTime(change.wait, origin, meterOf(voiceId, nodes), now),
        seconds: change.seconds,
      });
  };
  if (state) {
    const change = syncChange(id, nodes, { groups: before?.groups }, { groups: next?.groups }, settings);
    if (change) move("state", { ...change, db: groupDb(id, nodes, next) });
  }
  const path = glidePath(id, next, now);
  if (path) {
    moves.push({ fader: "volume", path });
    return moves;
  }
  const from = syncAt(before, now);
  const wasGliding = glidePath(id, before, now);
  if (state || wasGliding) {
    const db = parameterDb(id, nodes, next, settings);
    if (wasGliding || db !== parameterDb(id, nodes, from, settings))
      moves.push({ fader: "volume", gain: amplitude(db), start: now, seconds: 0.05 });
  } else move("volume", syncChange(id, nodes, from, next, settings));
  return moves;
}

// Layer gain before the user-controlled master: muted, soloed out, or the
// manual level or the inherited and authored levels, with the track's own
// Randomizer draw for this voice (voice.offsets: Player.schedule; the
// objects' above are in voice.inherited). A manual level replaces them all.
export function layerGain(voice: Pick<Voice,'inherited'> & Partial<Pick<Voice,'offsets'>>, id: number, { levels = {}, mutes = [], solos = [] }: Mix = {}, nodes: Catalog['objects'] = {}) {
  if (mutes.includes(id) || (solos.length && !solos.includes(id))) return 0;
  return amplitude(levels[id] ?? (voice.inherited + authoredDb(id, nodes) + (voice.offsets?.[id]?.volume ?? 0)));
}
