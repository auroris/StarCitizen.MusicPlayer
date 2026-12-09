import type { GameSync, ParamPoint } from "./wwise.ts";
import type { Catalog, WwiseObject, GameSyncSettings } from "../../types/catalog.d.ts";
import type { Voice, EffectParameter, Filter, MixContext } from "../../types/player.d.ts";
// How a Player voice's gains and filters (src/audio/engine.ts) move: game-sync
// faders pointed at the sync in force or moved by a change of it, a clip's
// envelope automation, the cutoff sweeps of its low-pass and high-pass
// filters and its effects' parameters. Works on Faders and AudioParams;
// makes no audio nodes.
import { amplitude, cutoffHz, evaluate, filterValue, groupDb, list, parameterDb, syncAt, syncDb, writePoints } from "./wwise.ts";
import { valueAt } from "../../public/music-engine-envelope.ts";
import { syncMoves } from "./engine-policy.ts";

// The filters a clip may play through: [Wwise automation name, BiquadFilter type].
export const FILTERS = [["LPF", "lowpass"], ["HPF", "highpass"]] as const;
const SWEEP = 0.1, // seconds between the points of a moving cutoff
  SWEEPS = 600; // at most this many

// A clip's LPF or HPF automation: an offset to its track's filter over the clip.
export function filterAutomation(node: WwiseObject | undefined, index: number, name: string) {
  return list(node?.pItems?.AkClipAutomation).find((a) => Number(a.uClipIndex) === index && a.eAutoType?.label === name);
}
// A clip's gain automation: its volume curve and fades.
export function clipAutomation(node: WwiseObject | undefined, index: number) {
  return list(node?.pItems?.AkClipAutomation).filter(
    (a) => Number(a.uClipIndex) === index &&
      ["Volume", "FadeIn", "FadeOut"].includes(a.eAutoType?.label),
  );
}

// Points a voice's faders at the game sync in force at `now`: state faders
// jump to their group's volume, the rest to their parameter volume or along
// a running glide (`glidePath(id, sync, now)`).
export function refreshFaders(voice: Voice, { nodes, sync, settings, now, glidePath }: MixContext & { sync: GameSync; glidePath?: (id: number, sync: GameSync, at: number) => [number, number][] | null }) {
  for (const [id, fader] of voice.faders ?? []) {
    const state = voice.stateFaders?.get(id);
    if (state) state.set(amplitude(groupDb(id, nodes, sync)), now);
    const db = state ? parameterDb : syncDb;
    const gain = amplitude(db(id, nodes, syncAt(sync, now), settings));
    const path = glidePath?.(id, sync, now);
    if (path) fader.follow(path, now);
    else fader.set(gain, now);
  }
}

// Moves a voice's faders for a change of game sync from `before` to `next` at
// `now` (syncMoves): its entry cue sounds at `origin` (context seconds).
export function moveFaders(voice: Voice, { nodes, settings, before, next, now, origin, glidePath }: MixContext & { before: GameSync; next: GameSync; origin: number; glidePath?: (id: number, sync: GameSync, at: number) => [number, number][] | null }) {
  for (const [id, fader] of voice.faders ?? []) {
    const state = voice.stateFaders?.get(id);
    const moves = syncMoves({ id, voiceId: voice.id, nodes, settings, before, next, now, origin, state: Boolean(state), glidePath });
    for (const m of moves) {
      const target = m.fader === "state" ? state : fader;
      if (!target) continue;
      if ("path" in m) target.follow(m.path, now);
      else target.set(m.gain, now, m.start, m.seconds);
    }
  }
}

// Moves `param` onto gain points (seconds, [time, gain, jump]) from `now` on:
// what it was doing is held at `now` (cancelAndHoldAtTime where the browser
// has it), then it jumps to the points' gain where they take over and
// follows the rest (writePoints).
export function automate(param: AudioParam, points: ParamPoint[], now: number) {
  const t0 = Math.max(now, points[0]?.[0] ?? now);
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now);
  else param.cancelScheduledValues(now);
  writePoints(param, [[t0, valueAt(points, t0), true], ...points.filter(([t]) => t > t0)]);
}

// A clip filter's cutoff from `from` on, as [time, hz, jump] points: where it
// stands, then along the clip's automation and the game parameters still
// gliding. `f` is { name, chain (the objects whose filter settings add up),
// automation, when (the clip's start), skip, offset }: `offset` is the sum of
// the chain's Randomizer draws for the voice, fixed for its life, so every
// retune for a change of game sync keeps it.
export function cutoffSweep(f: Filter, sync: GameSync, from: number, nodes: Catalog['objects'], settings: GameSyncSettings) {
  const points = f.automation?.pArrayGraphPoints?.AkRTPCGraphPoint,
    hz = (t: number) => {
      const at = syncAt(sync, t);
      let value = f.chain.reduce((sum, id) => sum + filterValue(id, nodes, at, settings, f.name), f.offset ?? 0);
      if (points) value += evaluate(points, t - f.when + f.skip);
      return cutoffHz(f.name, value);
    };
  return syncSweep(hz, sync, from, points ? [f.when - f.skip + Number(list(points).at(-1)?.From ?? 0)] : []);
}
// A value that follows the game sync, `value(t)`, as [time, value, jump]
// points from `from` until the last glide (or any of `ends`) is over.
export function syncSweep(value: (time: number) => number, sync: GameSync, from: number, ends: number[] = []) {
  const until = Math.max(from, ...Object.values(sync?.glides ?? {}).map((g) => g.end), ...ends),
    steps = Math.min(SWEEPS, Math.ceil((until - from) / SWEEP)),
    sweep: ParamPoint[] = [[from, value(from), true]];
  for (let k = 1; k <= steps; k++) {
    const t = from + ((until - from) * k) / steps;
    sweep.push([t, value(t), false]);
  }
  return sweep;
}
// An effect parameter's values from `from` on (engine-effects.ts: `e` is {
// value(sync, settings) }), along the game parameters still gliding.
export const effectSweep = (e: EffectParameter, sync: GameSync, from: number, settings: GameSyncSettings) =>
  syncSweep((t) => e.value(syncAt(sync, t), settings), sync, from);
