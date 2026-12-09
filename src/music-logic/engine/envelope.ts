// Gain envelopes of music voices: breakpoints [time, gain, jump] in samples,
// where a non-jump point ramps linearly from the one before (curves come as
// 16 linear pieces). The engine's fades and cuts (src/music-logic/engine/engine.ts) and
// helpers for whoever trims a voice's envelope afterwards. Pure: functions
// over points return new arrays; fadeIn/cut update the voice they are given.

import type { ParamPoint } from "../../audio/wwise.ts";
type Fade = { time: number; offset: number; curve: string; postExit?: boolean };
type Voice = { points: ParamPoint[]; start: number; stopAt: number; endAt: number; fadeOutAt?: number | null };

import { interpolate, shape } from "../../audio/wwise.ts";

// The gain at `t` (1 before the first point).
export function valueAt(points: ParamPoint[], t: number) {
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
// The gain just before `t`: as valueAt, without a jump at `t` (a ramp ending
// at `t` still arrives).
export function valueBefore(points: ParamPoint[], t: number) {
  const i = points.findIndex(([at, , jump]: [number, unknown, any]) => at === t && jump);
  return valueAt(i < 0 ? points : points.slice(0, i), t);
}
// Appends a fade from gain `from` at `start` to `to` over `duration` along
// `curve`: interpolate() with the `shape` given, shape(curve, u) of the way
// there, rising or falling alike, as Wwise interpolates (a "SineRecip"
// fade-out is its constant-power one).
export function fadePoints(points: ParamPoint[], start: number, duration: number, from: number, to: number, curve: string, shape: (curve: string, u: number) => number) {
  points.push([start, from, true]);
  if (!(duration > 0)) return void points.push([start, to, true]);
  // The last point is the gain asked for itself: a fade-out ends in silence.
  for (let k = 1; k <= 16; k++)
    points.push([start + Math.round((duration * k) / 16), k === 16 ? to : interpolate(from, to, curve, k / 16, shape), false]);
}

// The points before `t`.
export const before = (points: ParamPoint[], t: number): ParamPoint[] => points.filter(([at]) => at < t);
// The envelope from `t` on: the gain reached there as its first point.
export const startFrom = (points: ParamPoint[], t: number): ParamPoint[] => [[t, valueAt(points, t), true], ...points.filter(([at]) => at > t)];
// The envelope cut at `t`: as it was up to `t`, silent from it.
export const silenceFrom = (points: ParamPoint[], t: number): ParamPoint[] => [...before(points, t), [t, valueBefore(points, t), false], [t, 0, true]];
// The envelope ramped linearly from the gain at `from` to silence at `to`.
export const rampOut = (points: ParamPoint[], from: number, to: number): ParamPoint[] => [...before(points, from), [from, valueAt(points, from), false], [to, 0, false]];
// The envelope faded out from `t` over `T` samples along `curve`.
export function fadeOutFrom(points: ParamPoint[], t: number, T: number, curve: string) {
  const out = before(points, t);
  fadePoints(out, t, T, valueAt(points, t), 0, curve, shape);
  return out;
}

// Fades a voice in per a fade {time, offset, curve} placed on `anchor`; the
// part before its start is left out.
export function fadeIn(item: Voice, anchor: number, params: Fade) {
  const T = params?.time;
  if (!(T > 0)) return;
  const from = anchor + params.offset;
  if (from + T <= item.start) return;
  const points: ParamPoint[] = [];
  fadePoints(points, from, T, 0, 1, params.curve, shape);
  item.points = from >= item.start ? [[item.start, 0, true], ...points] : startFrom(points, item.start);
}
// Ends a voice at `B` the way a rule's source side {time, offset, curve,
// postExit} says: a fade (a source offset places the end of the fade
// relative to B), a cut at B, or the rest of the piece after its exit cue
// (postExit, when B is its exit). Never moves stopAt later or before start.
export function cut(item: Voice, B: number, params: Fade, atExit: boolean) {
  const T = params.time;
  let stop;
  if (T > 0) {
    const end = B + params.offset,
      from = end - T;
    stop = Math.min(item.endAt, end);
    if (from >= item.stopAt) return;
    item.fadeOutAt = from;
    const points = fadeOutFrom(item.points, from, T, params.curve);
    item.points = from >= item.start ? points : startFrom(points, item.start);
  } else {
    stop = params.postExit && atExit ? item.endAt : B;
    if (stop >= item.stopAt) return;
    item.points = [...before(item.points, stop), [stop, 0, true]];
  }
  item.stopAt = Math.max(item.start, Math.min(item.stopAt, stop));
}
// What a sounding voice becomes when its lane stops with a fade of `T`
// samples from `now`: {points, stopAt}.
export function tailFade(item: Voice, now: number, T: number, curve: string) {
  return { points: fadeOutFrom(item.points, now, T, curve ?? "Linear"), stopAt: Math.min(item.stopAt, now + T) };
}
