import type { PlayableSegment, Draft } from "../../types/player.d.ts";
import type { Catalog, SegmentTrack } from "../../types/catalog.d.ts";
export function availableTakes(track: SegmentTrack, media: Catalog['media']) {
  return [
    ...new Set(
      track.clips
        .filter((clip) => clip.audio || media[clip.sourceID])
        .map((clip) => clip.trackID),
    ),
  ];
}
export function selectedTakes(base: PlayableSegment | null, media: Catalog['media'], settings: Draft, customTakes: boolean) {
  const result: Record<number, number> = {};
  for (const track of base?.tracks || []) {
    const ids = availableTakes(track, media);
    const choice = customTakes ? settings?.takes[track.id] : null;
    result[track.id] = choice != null && ids.includes(choice) ? choice : ids[0];
  }
  return result;
}
export function mixSettings(draft: Draft, custom: boolean, solos: Set<number>) {
  return custom
    ? {
        custom: true,
        levels: draft.levels,
        mutes: draft.mutes,
        master: draft.master,
        solos: [...solos],
      }
    : {};
}

export function setLevel(draft: Draft, id: number | null, value: number | undefined) {
  if (id === null) draft.master = value ?? 0;
  else if (value === undefined) delete draft.levels[id];
  else draft.levels[id] = value;
}
export function toggleMute(draft: Draft, id: number) {
  draft.mutes = draft.mutes.includes(id)
    ? draft.mutes.filter((x) => x !== id)
    : [...draft.mutes, id];
}
export function toggleSolo(solos: Set<number>, id: number) {
  if (solos.has(id)) solos.delete(id);
  else solos.add(id);
}
export function setTake(draft: Draft, track: number, id: number | undefined) {
  if (id === undefined) delete draft.takes[track];
  else draft.takes[track] = id;
}
export function resetDraft(draft: Draft) {
  draft.levels = {};
  draft.takes = {};
  draft.mutes = [];
  draft.master = 0;
  draft.custom = false;
}
