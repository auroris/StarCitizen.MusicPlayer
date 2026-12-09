import type { ChoiceId, LibraryCue } from "./library.ts";
import type { PlayableSegment } from "../../types/player.d.ts";
import type { ResolveVariation } from "../../public/variation-state.ts";
import type { Nodes } from "../audio/wwise.ts";
import { displayBpm } from "../audio/wwise.ts";

type SourceKey = number | string;
interface Owner {
  cue: LibraryCue; id: ChoiceId; number: number; durationMs: number; layers: number; bpm: number; sources: Set<SourceKey>;
}
export type SharedVersion = Omit<Owner, "sources"> & { shared: number; currentTotal: number; targetTotal: number; exact: boolean };
export interface SharedGroup {
  cue: LibraryCue; versions: SharedVersion[]; shared: number; currentTotal: number; exact: boolean; searchText: string;
}

function sourceIds(segment: PlayableSegment) {
  const ids = new Set<SourceKey>();
  for (const track of segment?.tracks || [])
    for (const clip of track.clips || []) {
      if (clip.sourceID) ids.add(clip.sourceID);
      // File-only cues have a path and no Wwise recording ID.
      else if (clip.audio) ids.add(clip.audio);
    }
  return ids;
}

// Keyed by the cue list: built once and reused while the list stands. A
// caller that changes a cue's choices in place must forgetCues(cues).
const indexCache = new WeakMap<LibraryCue[], { resolve: ResolveVariation; nodes: Nodes | null; bySource: Map<SourceKey, Owner[]> }>();

export function forgetCues(cues: LibraryCue[]) {
  indexCache.delete(cues);
}

function getSourceIndex(cues: LibraryCue[], resolve: ResolveVariation, nodes: Nodes | null) {
  const cached = indexCache.get(cues);
  if (cached && cached.resolve === resolve && cached.nodes === nodes)
    return cached.bySource;

  // A segment can appear under both Global Music and a specific named cue;
  // attribute each segment to the narrowest cue that contains it.
  const owners = new Map<ChoiceId, Owner>();
  for (const cue of cues) {
    const totalChoices = cue.choices.length;
    for (const [index, id] of cue.choices.entries()) {
      const previous = owners.get(id);
      if (previous && previous.cue.choices.length <= totalChoices) continue;
      const segment = resolve(id);
      if (!segment) continue;
      const sources = sourceIds(segment);
      if (!sources.size) continue;
      const bpm = displayBpm(typeof id === "number" ? id : undefined, nodes);
      owners.set(id, {
        cue,
        id,
        number: index + 1,
        sources,
        durationMs: segment.durationMs ?? 0,
        layers: segment.tracks?.length || 0,
        bpm,
      });
    }
  }

  const bySource = new Map<SourceKey, Owner[]>();
  for (const owner of owners.values()) {
    for (const source of owner.sources) {
      let bucket = bySource.get(source);
      if (!bucket) {
        bucket = [];
        bySource.set(source, bucket);
      }
      bucket.push(owner);
    }
  }

  indexCache.set(cues, { resolve, nodes, bySource });
  return bySource;
}

export function matchingCues(current: PlayableSegment | null | undefined, cues: LibraryCue[], resolve: ResolveVariation, choices: ChoiceId[] = [], nodes: Nodes | null = null) {
  if (!current || !cues?.length) return [];
  const inCue = new Set(choices);
  const sources = sourceIds(current);
  const currentTotal = sources.size;
  if (!currentTotal) return [];

  const bySource = getSourceIndex(cues, resolve, nodes);
  const counts = new Map<Owner, number>();

  for (const source of sources) {
    const bucket = bySource.get(source);
    if (!bucket) continue;
    for (const owner of bucket) {
      if (inCue.has(owner.id)) continue;
      counts.set(owner, (counts.get(owner) || 0) + 1);
    }
  }

  const groups = new Map<ChoiceId, SharedGroup>();
  for (const [owner, shared] of counts) {
    const targetTotal = owner.sources.size;
    const exact = shared === currentTotal && shared === targetTotal;
    let group = groups.get(owner.cue.id);
    if (!group) {
      const locs = owner.cue.locations ? [...owner.cue.locations].join(" ") : "";
      group = {
        cue: owner.cue,
        versions: [],
        shared: 0,
        currentTotal,
        exact: false,
        searchText: (owner.cue.name + " " + locs).toLowerCase(),
      };
      groups.set(owner.cue.id, group);
    }
    group.versions.push({
      cue: owner.cue,
      id: owner.id,
      number: owner.number,
      shared,
      currentTotal,
      targetTotal,
      exact,
      durationMs: owner.durationMs,
      layers: owner.layers,
      bpm: owner.bpm,
    });
    if (shared > group.shared) group.shared = shared;
    if (exact) group.exact = true;
  }

  for (const group of groups.values())
    group.versions.sort((a, b) => a.number - b.number);

  return [...groups.values()].sort(
    (a, b) =>
      Number(b.exact) - Number(a.exact) ||
      b.shared - a.shared ||
      a.cue.name.localeCompare(b.cue.name),
  );
}

export function filterSharedCues(groups: SharedGroup[], query = "") {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return groups;
  return groups.filter((group) =>
    tokens.every((token) => group.searchText.includes(token)),
  );
}
