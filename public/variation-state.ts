import type { PlayableSegment } from "../types/player.d.ts";
import type { Catalog } from "../types/catalog.d.ts";
import type { ChoiceId } from "../src/catalog/library.ts";

import { displayBpm, list } from "../src/audio/wwise.ts";
import { availableTakes } from "./mix-state.ts";

export type ResolveVariation = (id: ChoiceId) => PlayableSegment | undefined | null;
interface VariationCatalog {
  resolve: ResolveVariation;
  nodes?: Catalog["objects"];
  media?: Catalog["media"];
}
export type Variation = ReturnType<typeof describeVariations>[number];
export type VariationFilter = ReturnType<typeof emptyVariationFilter>;
export interface CueHistoryEntry { cueId: ChoiceId; segmentId: ChoiceId; cueName: string; number: number; total: number }

// Soundbank name without its music prefix, for display: "MUS_Pyro_Space" → "Pyro Space".
export const shortBankName = (bank?: string) =>
  String(bank || "")
    .replace(/^(?:MUS|ENVP_Music|ENVA_Music|MXGS)_/i, "")
    .replaceAll("_", " ");

// The Versions filter with nothing narrowed down.
export const emptyVariationFilter = () => ({
  query: "",
  bank: "",
  layers: "",
  length: "",
  sort: "index",
});

export function describeVariations(
  choices: ChoiceId[],
  { resolve, nodes = {}, media = {} }: VariationCatalog,
) {
  return choices.map((id, index) => {
    const seg = resolve(id);
    const node = typeof id === "number" ? nodes[id] : undefined;
    const durationMs = seg?.durationMs ?? 0;
    const tracks = seg?.tracks || [];
    const layers = tracks.length;
    const altTakeLayers = tracks.filter(
      (t) => availableTakes(t, media).length > 1,
    ).length;
    const bpm = displayBpm(typeof id === "number" ? id : undefined, nodes);
    const markers = list(seg?.markers?.AkMusicMarkerWwise)
      .map((m) => (m?.pMarkerName || "").trim())
      .filter((name) => name && !/^(entry|exit)\b/i.test(name));
    const bank = seg?.bank || node?.bank || "";
    const shortBank = shortBankName(bank);
    return {
      index,
      number: index + 1,
      id,
      durationMs,
      layers,
      altTakeLayers,
      bpm,
      bank,
      shortBank,
      markers,
      searchText: [
        String(index + 1),
        "#" + (index + 1),
        id,
        bank,
        shortBank,
        bpm ? bpm + " bpm" : "",
        ...markers,
      ]
        .join(" ")
        .toLowerCase(),
    };
  });
}

// describeVariations for a caller that asks again and again (every render):
// the last answer is reused while the choices list and the lookups are the
// same objects. A cue's choices are replaced, never edited in place, and the
// catalog does not change under a list.
export function variationDescriber() {
  let last: (VariationCatalog & { choices: ChoiceId[]; items: Variation[] }) | undefined;
  return (choices: ChoiceId[], { resolve, nodes, media }: VariationCatalog) => {
    if (!last || last.choices !== choices || last.resolve !== resolve || last.nodes !== nodes || last.media !== media)
      last = { choices, resolve, nodes, media, items: describeVariations(choices, { resolve, nodes, media }) };
    return last.items;
  };
}

export function filterVariations(items: Variation[], filter: Partial<VariationFilter> = {}) {
  const query = (filter.query || "").trim().toLowerCase();
  const bank = filter.bank || "";
  const length = filter.length || "";
  const layers = filter.layers || "";
  const sort = filter.sort || "index";

  let result = items.filter((item) => {
    if (bank && item.bank !== bank) return false;
    if (layers === "multi" && item.layers < 2) return false;
    if (layers === "single" && item.layers !== 1) return false;
    if (layers === "takes" && item.altTakeLayers < 1) return false;
    const sec = item.durationMs / 1000;
    if (length === "short" && sec >= 30) return false;
    if (length === "medium" && (sec < 30 || sec >= 120)) return false;
    if (length === "long" && sec < 120) return false;
    if (query) {
      if (/^#\d+$/.test(query)) {
        if (String(item.number) !== query.slice(1)) return false;
      } else if (/^\d+$/.test(query)) {
        if (String(item.number) !== query && !String(item.id).includes(query)) return false;
      } else if (!item.searchText.includes(query)) {
        return false;
      }
    }
    return true;
  });

  if (sort !== "index") {
    result = [...result];
    if (sort === "duration-desc") result.sort((a, b) => b.durationMs - a.durationMs || a.index - b.index);
    else if (sort === "duration-asc") result.sort((a, b) => a.durationMs - b.durationMs || a.index - b.index);
    else if (sort === "layers-desc") result.sort((a, b) => b.layers - a.layers || b.durationMs - a.durationMs);
    else if (sort === "bpm-desc") result.sort((a, b) => b.bpm - a.bpm || a.index - b.index);
  }
  return result;
}

export function adjacentVariation(choices: ChoiceId[], currentId: ChoiceId, delta: number) {
  if (choices.length < 2) return null;
  const idx = choices.indexOf(currentId);
  const start = idx >= 0 ? idx : 0;
  return choices[(start + delta + choices.length) % choices.length];
}

export function createNavHistory(limit = 50) {
  let entries: CueHistoryEntry[] = [];
  let index = -1;

  return {
    visit(entry: CueHistoryEntry) {
      if (entry?.cueId == null) return;
      if (index >= 0 && entries[index].cueId === entry.cueId) {
        entries[index] = { ...entries[index], ...entry };
        return;
      }
      entries = entries.slice(0, index + 1);
      entries.push({ ...entry });
      if (entries.length > limit) entries.shift();
      index = entries.length - 1;
    },
    updateCurrent(patch: Partial<CueHistoryEntry>) {
      if (index < 0 || !patch) return;
      entries[index] = { ...entries[index], ...patch };
    },
    canBack() {
      return index > 0;
    },
    canForward() {
      return index >= 0 && index < entries.length - 1;
    },
    previous() {
      return index > 0 ? entries[index - 1] : null;
    },
    next() {
      return index >= 0 && index < entries.length - 1 ? entries[index + 1] : null;
    },
    back() {
      if (index <= 0) return null;
      index--;
      return entries[index];
    },
    forward() {
      if (index < 0 || index >= entries.length - 1) return null;
      index++;
      return entries[index];
    },
    clear() {
      entries = [];
      index = -1;
    },
  };
}
