import { displayBpm } from "./wwise.js";
function sourceIds(segment) {
  const ids = new Set();
  for (const track of segment?.tracks || [])
    for (const clip of track.clips || [])
      if (clip.sourceID && clip.sourceID !== "0") ids.add(clip.sourceID);
  return ids;
}

// Keyed by the cue list: built once and reused while the list stands. A
// caller that changes a cue's choices in place must forgetCues(cues).
const indexCache = new WeakMap();

export function forgetCues(cues) {
  indexCache.delete(cues);
}

function getSourceIndex(cues, resolve, nodes) {
  const cached = indexCache.get(cues);
  if (cached && cached.resolve === resolve && cached.nodes === nodes)
    return cached.bySource;

  // A segment can appear under both Global Music and a specific named cue;
  // attribute each segment to the narrowest cue that contains it.
  const owners = new Map();
  for (const cue of cues) {
    const totalChoices = cue.choices.length;
    for (const [index, id] of cue.choices.entries()) {
      const previous = owners.get(id);
      if (previous && previous.cue.choices.length <= totalChoices) continue;
      const segment = resolve(id);
      if (!segment) continue;
      const sources = sourceIds(segment);
      if (!sources.size) continue;
      const bpm = displayBpm(id, nodes);
      owners.set(id, {
        cue,
        id,
        number: index + 1,
        sources,
        durationMs: Number(segment.durationMs || 0),
        layers: segment.tracks?.length || 0,
        bpm,
      });
    }
  }

  const bySource = new Map();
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

export function matchingCues(current, cues, resolve, choices = [], nodes = null) {
  if (!current || !cues?.length) return [];
  const inCue = new Set(choices);
  const sources = sourceIds(current);
  const currentTotal = sources.size;
  if (!currentTotal) return [];

  const bySource = getSourceIndex(cues, resolve, nodes);
  const counts = new Map();
  const ownersById = new Map();

  for (const source of sources) {
    const bucket = bySource.get(source);
    if (!bucket) continue;
    for (const owner of bucket) {
      if (inCue.has(owner.id)) continue;
      counts.set(owner.id, (counts.get(owner.id) || 0) + 1);
      if (!ownersById.has(owner.id)) ownersById.set(owner.id, owner);
    }
  }

  const groups = new Map();
  for (const [id, shared] of counts) {
    const owner = ownersById.get(id);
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

export function filterSharedCues(groups, query = "") {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return groups;
  return groups.filter((group) =>
    tokens.every((token) => group.searchText.includes(token)),
  );
}
