// Game-sync values as the session passes them around: { groups, parameters },
// each a dictionary of id → value. In a change, null clears a value.

export const copySync = (s) => ({ groups: { ...s?.groups }, parameters: { ...s?.parameters } });
export const sameSync = (a, b) => JSON.stringify(a) === JSON.stringify(b);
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
