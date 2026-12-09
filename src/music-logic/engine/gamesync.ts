// Game sync bookkeeping for the music engine (src/music-logic/engine/engine.ts): the
// values set ({groups, parameters}), what a change changes, and how a moving
// parameter glides there (glides: id → {from, to, start, end, curve |
// filter, steps}; steps are the times it crosses a switch threshold, then
// its end). Pure over plain state; where noted, `glides` is updated in place
// so the engine's state keeps its key order.
import type { GameSyncSettings } from "../../../types/catalog.d.ts";
import type { GameSync, Glide } from "../../audio/wwise.ts";
import { authoredGlide, glideValue, parameterValue } from "../../audio/wwise.ts";
import { RATE, fromMs, glideCrossing } from "./catalog.ts";

type Sync = Required<Pick<GameSync, "groups" | "parameters">>;
type ParamKey = `${number}`;
type Transitions = Record<string, { transitionMs?: number; curve?: string; bypass?: boolean }>;
type Glides = Record<string, Glide & { steps: number[] }>;
type Change = { type: "group" | "parameter"; id: ParamKey; before: number | null; after: number | null; glide?: Glide };

export const cloneSync = (s?: GameSync) => ({ groups: { ...s?.groups }, parameters: { ...s?.parameters } });
export const sameEntries = (a: Record<string, number> = {}, b: Record<string, number> = {}) => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => k in b && a[k] === b[k]);
};
export const sameSync = (a: GameSync, b: GameSync) => sameEntries(a.groups, b.groups) && sameEntries(a.parameters, b.parameters);

// The sync after a change {groups?, parameters?}: null (or "" for a group)
// clears a value; group values are state or switch ids.
export function nextSync(before: GameSync, { groups = {}, parameters = {} }: { groups?: Record<string, number | null | "">; parameters?: Record<string, number | null> }) {
  const next = cloneSync(before);
  for (const [g, v] of Object.entries(groups ?? {}))
    if (v == null || v === "") delete next.groups[g];
    else next.groups[g] = v;
  for (const [p, v] of Object.entries(parameters ?? {}))
    if (v == null) delete next.parameters[p];
    else next.parameters[p] = Number(v);
  return next;
}
// Whether a change does anything: a value differs, or a parameter given a
// transition (`how`: id → {transitionMs, curve, bypass}) is still moving.
export const syncChanged = (before: Sync, next: Sync, glides: Glides, how: Transitions = {}) => !sameSync(next, before) || Object.keys(how).some((id) => glides[id]);

// How a parameter goes from where it is at `now` to `to`: along a
// transition's curve, by its authored slew rate or filtering
// (settings.ramps), or at once (null).
export function glide(id: ParamKey, to: number, { transitionMs, curve, bypass }: Transitions[string] = {}, { now, sync, glides, settings }: { now: number; sync: GameSync; glides: Glides; settings: Partial<GameSyncSettings> }) {
  const g = glides[id],
    from = g ? glideValue(g, now) : parameterValue(id, sync, settings);
  if (from === to) return null;
  const time = fromMs(transitionMs);
  if (time > 0) return { from, to, start: now, end: now + time, curve: curve ?? "Linear" };
  return authoredGlide(bypass ? undefined : settings.ramps?.[id], from, to, now, RATE);
}
// The times a glide crosses one of `thresholds` (sorted values at which a
// switch group it drives changes), then its end.
export function glideSteps(thresholds: number[], g: Glide) {
  const at = thresholds.map((x) => glideCrossing(g, x)).filter((t): t is number => t != null && t < g.end);
  return [...new Set([...at, g.end])].sort((a, b) => a - b);
}

// The changes from `before` to `next` at `now` ({type: "group"|"parameter",
// id, before, after, glide?}, groups first, in key order), a parameter given
// a transition in `how` counting while it is moving. Updates `glides` in
// place: a moving parameter gets its glide with steps, one that arrives at
// once loses it. thresholds(id): the parameter's switch thresholds.
export function planChanges(before: Sync, next: Sync, glides: Glides, how: Transitions, { now, settings, thresholds }: { now: number; settings: Partial<GameSyncSettings>; thresholds: (id: ParamKey) => number[] }) {
  const out: Change[] = [];
  for (const [type, key] of [["group", "groups"], ["parameter", "parameters"]] as const)
    for (const id of new Set([...Object.keys(before[key]), ...Object.keys(next[key]), ...(type === "parameter" ? Object.keys(how) : [])] as ParamKey[]))
      if (before[key][id] !== next[key][id] || (type === "parameter" && glides[id] && Object.hasOwn(how, id))) {
        const change: Change = { type, id, before: before[key][id] ?? null, after: next[key][id] ?? null };
        if (type === "parameter") {
          const g = glide(id, parameterValue(id, next, settings), how[id], { now, sync: before, glides, settings });
          if (g) {
            glides[id] = { ...g, steps: glideSteps(thresholds(id), g) };
            change.glide = g;
          } else delete glides[id];
        }
        out.push(change);
      }
  return out;
}

// Drops the steps of every glide due by `now`, and the glides that arrived
// (in place). True when any stepped: the switches they drive may change.
export function stepGlides(glides: Glides, now: number) {
  let moved = false;
  for (const [id, g] of Object.entries(glides)) {
    while (g.steps.length && g.steps[0] <= now) ((moved = true), g.steps.shift());
    if (!g.steps.length) delete glides[id];
  }
  return moved;
}
