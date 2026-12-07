export function availableTakes(track, media) {
  return [
    ...new Set(
      track.clips
        .filter((clip) => clip.audio || media[clip.sourceID])
        .map((clip) => clip.trackID),
    ),
  ];
}
export function selectedTakes(base, media, settings, customTakes) {
  const result = {};
  for (const track of base?.tracks || []) {
    const ids = availableTakes(track, media);
    const choice = customTakes ? settings?.takes[track.id] : null;
    result[track.id] = ids.includes(choice) ? choice : ids[0];
  }
  return result;
}
export function mixSettings(draft, custom, solos) {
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

export function setLevel(draft, id, value) {
  if (id === null) draft.master = value ?? 0;
  else if (value === undefined) delete draft.levels[id];
  else draft.levels[id] = value;
}
export function toggleMute(draft, id) {
  draft.mutes = draft.mutes.includes(id)
    ? draft.mutes.filter((x) => x !== id)
    : [...draft.mutes, id];
}
export function toggleSolo(solos, id) {
  if (solos.has(id)) solos.delete(id);
  else solos.add(id);
}
export function setTake(draft, track, id) {
  if (id === undefined) delete draft.takes[track];
  else draft.takes[track] = id;
}
export function resetDraft(draft) {
  draft.levels = {};
  draft.takes = {};
  draft.mutes = [];
  draft.master = 0;
  draft.custom = false;
}
