// Saved mixes: the records in the store, the one loaded into the desk and the
// one being repaired (its base segment or some of its layers are missing).
// The selection is read through getSelection() ({ selected, segment, choices,
// draft }); choose/setSegment change it, retake() drops the solos and picks
// the takes again for the draft just loaded.
export function createMixPresets({
  store,
  getCues,
  isSwitchCue = () => false,
  getSelection,
  choose,
  setSegment,
  retake,
  playback,
  openSave,
  newId = () => crypto.randomUUID(),
  onBrowse,
  onChange,
  onStatus,
}) {
  let records = [],
    loadedId = "",
    repair = null;

  function buildRecord(name, id, target, base) {
    const { draft } = getSelection();
    return {
      tracks: base.tracks.map((t) => t.id),
      id: id ?? newId(),
      cue: target.id,
      cueName: target.name,
      base: base.id,
      name,
      mix: structuredClone(
        draft.custom
          ? {
              levels: draft.levels,
              takes: draft.takes,
              mutes: draft.mutes,
              master: draft.master,
            }
          : { levels: {}, takes: {}, mutes: [], master: 0 },
      ),
    };
  }

  async function loadRecords() {
    const saved = await store.savedMixes();
    const cues = getCues();
    records = saved.map(record => {
      if (!isSwitchCue(record.cue)) return record;
      const original = cues.find(q => q.id === record.cue);
      if (original?.audio || original?.choices.includes(record.base)) return record;
      const owner = cues.find(q => q.choices.includes(record.base));
      return owner ? { ...record, cue: owner.id, cueName: owner.name } : record;
    });
  }

  function saveMixAsNew() {
    const { selected: target, segment: base } = getSelection();
    openSave({
      title: "Save mix",
      initialName: "",
      initialId: "",
      isCurrent: () => {
        const { selected, segment } = getSelection();
        return target === selected && base === segment;
      },
      lookup: (name) =>
        records.find((r) => r.cue === target.id && r.name === name),
      async save(name) {
        const record = buildRecord(name, null, target, base);
        await store.storeMix(record);
        await loadRecords();
        repair = null;
        loadedId = record.id;
        onBrowse();
        onChange();
        onStatus("Saved " + name);
      },
    });
  }

  async function updateLoadedMix(record) {
    const { selected: target, segment: base } = getSelection();
    const updated = buildRecord(record.name, record.id, target, base);
    await store.storeMix(updated);
    await loadRecords();
    const { selected, segment } = getSelection();
    if (selected !== target || segment !== base || loadedId !== record.id) return;
    repair = null;
    loadedId = updated.id;
    onBrowse();
    onChange();
    onStatus("Updated " + updated.name);
  }

  function renameLoadedMix(record) {
    openSave({
      title: "Rename mix",
      initialName: record.name,
      initialId: record.id,
      isCurrent: () => loadedId === record.id,
      lookup: (name) =>
        records.find(
          (r) => r.id !== record.id && r.cue === record.cue && r.name === name,
        ),
      async save(name) {
        await store.storeMix({ ...record, name });
        await loadRecords();
        if (repair?.id === record.id) repair = { ...record, name };
        onBrowse();
        onChange();
        onStatus("Renamed to " + name);
      },
    });
  }

  async function deleteSavedMix(record) {
    await store.deleteMix(record.id);
    await loadRecords();
    if (loadedId === record.id) loadedId = "";
    if (repair?.id === record.id) repair = null;
    onBrowse();
    onChange();
    onStatus("Deleted " + record.name);
  }

  function loadRecord(r) {
    const wasPlaying = playback.running();
    const target = getCues().find((q) => q.id === r.cue);
    const switchedCue = Boolean(target && target !== getSelection().selected);
    if (switchedCue) choose(target, target.choices[0], { autoPlay: false });
    const { segment, choices } = getSelection();
    if (!target || !segment || !choices.includes(r.base)) {
      onStatus(
        `Segment ${r.base} is unavailable. Choose a replacement and rebase "${r.name}".`,
      );
      loadedId = r.id;
      repair = r;
      onChange();
      return;
    }
    repair = null;
    const at = !switchedCue && segment.id === r.base ? playback.elapsed() : 0;
    playback.stop();
    setSegment(r.base, { renderNow: false });
    // setSegment opened the draft for the base segment.
    const { draft } = getSelection();
    Object.assign(draft, {
      levels: { ...r.mix.levels }, takes: { ...r.mix.takes },
      mutes: [...(r.mix.mutes ?? [])], master: Number(r.mix.master) || 0,
    });
    draft.sourceTracks = [...(r.tracks || [])];
    draft.custom = true;
    loadedId = r.id;
    retake();
    playback.setPosition(at);
    onChange();
    onStatus("Loaded " + r.name);
    if (wasPlaying) playback.play(at).catch((e) => onStatus(e.message));
  }

  async function rebase(r) {
    const { selected: target, segment: base } = getSelection();
    const record = {
      ...r,
      cue: target.id,
      cueName: target.name,
      base: base.id,
    };
    await store.storeMix(record);
    await loadRecords();
    const { selected, segment } = getSelection();
    if (repair !== r || selected !== target || segment !== base) return;
    repair = null;
    onBrowse();
    loadRecord(record);
  }

  return {
    get records() {
      return records;
    },
    get loadedId() {
      return loadedId;
    },
    get repair() {
      return repair;
    },
    loadRecords,
    // A new segment was opened, or the Original mix restored.
    clearLoaded() {
      loadedId = "";
    },
    clearRepair() {
      repair = null;
    },
    saveMixAsNew,
    updateLoadedMix,
    renameLoadedMix,
    deleteSavedMix,
    loadRecord,
    rebase,
  };
}
