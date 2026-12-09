import type { Draft } from "../../../../../types/player.d.ts";

export interface StripModel {
  label: string;
  /** A layer's track id; null for the master. */
  id: number | null;
  base: number;
  level: number;
  muted: boolean;
  solo: boolean;
  manual: boolean;
  takes: number[];
  activeTake?: number;
}

// The desk: a strip per layer ("L1", "L2", …) and the master. `base(id)` is
// a layer's authored level, `takes(i)` the takes layer i can play. While
// the mix is the game's, faders show the authored levels and no layer is
// muted or soloed.
export function deskModel(trackIds: number[], draft: Draft, solos: ReadonlySet<number>, variants: Record<number, number>,
  base: (id: number) => number, takes: (index: number) => number[]): StripModel[] {
  const custom = draft.custom;
  const layers = trackIds.map((id, index): StripModel => {
    const layerBase = base(id), layerTakes = takes(index);
    return {
      label: "L" + (index + 1), id, base: layerBase,
      level: custom ? (draft.levels[id] ?? layerBase) : layerBase,
      muted: custom && draft.mutes.includes(id),
      solo: custom && solos.has(id),
      manual: Object.hasOwn(draft.levels, id),
      takes: layerTakes,
      activeTake: variants[id] ?? layerTakes[0],
    };
  });
  return [...layers, {
    label: "Master", id: null, base: 0, level: custom ? draft.master : 0, muted: false, solo: false, manual: false, takes: [],
  }];
}

// The strip's class: master, muted, soloed.
export const stripClass = (strip: Pick<StripModel, "id" | "muted" | "solo">) =>
  "strip" + (strip.id === null ? " master" : "") + (strip.muted ? " is-muted" : "") + (strip.solo ? " is-solo" : "");
