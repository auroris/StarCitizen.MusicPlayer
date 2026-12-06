// Game-sync values as the session passes them around: { groups, parameters },
// each a dictionary of id → value. In a change, null clears a value. The
// engine's own gameSync() may also carry `glides` (parameters still moving,
// in simulation time): those are for the host's mix only.

export const copySync = (s) => ({ groups: { ...s?.groups }, parameters: { ...s?.parameters } });
// The same values; a parameter still gliding to its value does not count.
export const sameSync = (a, b) => JSON.stringify(copySync(a)) === JSON.stringify(copySync(b));
// Engine sync for the host, its glides moved by `k` samples onto the
// clock the host is given voices on.
export function hostSync(sync, k) {
  if (!sync?.glides) return sync;
  const glides = {};
  for (const [id, g] of Object.entries(sync.glides)) glides[id] = { ...g, start: g.start + k, end: g.end + k };
  return { ...sync, glides };
}
export const noChange = (d) => !Object.keys(d.groups).length && !Object.keys(d.parameters).length;

// The change that turns `from` into `to`.
export function diffSync(from, to) {
  const out = { groups: {}, parameters: {} };
  for (const key of ["groups", "parameters"])
    for (const id of new Set([...Object.keys(from[key]), ...Object.keys(to[key])]))
      if (from[key][id] !== to[key][id]) out[key][id] = to[key][id] ?? null;
  return out;
}

// `sync` with a change made, in place.
export function applySync(sync, change) {
  for (const key of ["groups", "parameters"])
    for (const [id, v] of Object.entries(change[key] ?? {})) {
      if (v == null) delete sync[key][id];
      else sync[key][id] = v;
    }
  return sync;
}
