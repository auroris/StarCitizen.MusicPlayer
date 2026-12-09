import type { GameSync } from "../../../../audio/wwise.ts";

// The game state after one state group or game parameter is set (`value`)
// or cleared (undefined).
export function changedSync(sync: GameSync, kind: "groups" | "parameters", id: number, value: number | undefined): GameSync {
  const next = { groups: { ...sync.groups }, parameters: { ...sync.parameters } };
  if (value === undefined) delete next[kind][id];
  else next[kind][id] = value;
  return next;
}

// A state group's options as [value, text]: None, then its states. A state
// these layers have no setting for still shows while it is set, and while it
// is where the music starts (`also`, so it can be picked again), named from
// `names`.
export function stateOptions(states: readonly (readonly [number, string])[], also: readonly (number | undefined)[],
  names: Record<number, string> | undefined, clean: (name: string) => string) {
  const options: [string, string][] = [["", "None"], ...states.map(([id, name]) => [String(id), clean(name)] as [string, string])];
  for (const extra of new Set(also))
    if (extra != null && !states.some(([id]) => id === extra)) options.push([String(extra), clean(names?.[extra] ?? "State " + extra)]);
  return options;
}

// A parameter's default, as its field's title says it.
export const defaultText = (value: number) => String(Number(value.toPrecision(4)));
