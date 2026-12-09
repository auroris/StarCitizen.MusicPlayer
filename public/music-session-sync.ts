// Game-sync values as the session passes them around: { groups, parameters },
// each a dictionary of id → value. In a change, null clears a value. The
// engine's own gameSync() may also carry `glides` (parameters still moving,
// in simulation time): those are for the host's mix only.

import type { GameSync } from "../src/audio/wwise.ts";
export type SyncState = Required<Pick<GameSync, "groups" | "parameters">>;
export type SyncChange = { groups: Record<string, number | null>; parameters: Record<string, number | null> };
export const copySync = (s?: GameSync): SyncState => ({ groups: { ...s?.groups }, parameters: { ...s?.parameters } });
// Each value compared as JSON would be, in any key order.
const sameEntries = (a: Record<string, number>, b: Record<string, number>) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
// The same values; a parameter still gliding to its value does not count.
export const sameSync = (a: GameSync, b: GameSync) => {
  const x = copySync(a),
    y = copySync(b);
  return sameEntries(x.groups, y.groups) && sameEntries(x.parameters, y.parameters);
};
// A game sync with its glide times mapped through `time`.
export function timedGlides(sync: GameSync, time: (samples: number) => number) {
  if (!sync?.glides) return sync;
  const glides: NonNullable<GameSync["glides"]> = {};
  for (const [id, g] of Object.entries(sync.glides)) glides[id] = { ...g, start: time(g.start), end: time(g.end) };
  return { ...sync, glides };
}
// Engine sync for the host, its glides moved by `k` samples onto the
// clock the host is given voices on.
export function hostSync(sync: GameSync, k: number) {
  return timedGlides(sync, (t: number) => t + k);
}
export const noChange = (d: SyncChange) => !Object.keys(d.groups).length && !Object.keys(d.parameters).length;

// The change that turns `from` into `to`.
export function diffSync(from: SyncState, to: SyncState) {
  const out: SyncChange = { groups: {}, parameters: {} };
  for (const key of ["groups", "parameters"] as const)
    for (const id of new Set([...Object.keys(from[key]), ...Object.keys(to[key])]))
      if (from[key][id] !== to[key][id]) out[key][id] = to[key][id] ?? null;
  return out;
}

// `sync` with a change made, in place.
export function applySync(sync: SyncState, change: Partial<SyncChange>) {
  for (const key of ["groups", "parameters"] as const)
    for (const [id, v] of Object.entries(change[key] ?? {})) {
      if (v == null) delete sync[key][id];
      else sync[key][id] = v;
    }
  return sync;
}
