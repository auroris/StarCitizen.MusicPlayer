import { displayBpm } from "./wwise.js";
import { availableTakes } from "./mix-state.js";

const toList = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

// Soundbank name without its music prefix, for display: "MUS_Pyro_Space" → "Pyro Space".
export const shortBankName = (bank) =>
  String(bank || "")
    .replace(/^(?:MUS|ENVP_Music|ENVA_Music|MXGS)_/i, "")
    .replaceAll("_", " ");

// Saved mixes per key (the cue by default): Map key → count.
export function savedCounts(records, keyOf = (r) => r.cue) {
  const counts = new Map();
  for (const r of records) counts.set(keyOf(r), (counts.get(keyOf(r)) || 0) + 1);
  return counts;
}

// The Versions filter with nothing narrowed down.
export const emptyVariationFilter = () => ({
  query: "",
  bank: "",
  layers: "",
  length: "",
  sort: "index",
  onlySaved: false,
});

export function describeVariations(
  choices,
  { resolve, nodes = {}, media = {}, cueId = "", records = [], drafts = new Map() },
) {
  const savedByBase = savedCounts(
    records.filter((r) => r.cue === cueId),
    (r) => r.base,
  );
  return choices.map((id, index) => {
    const seg = resolve(id);
    const node = nodes[id];
    const durationMs = Number(seg?.durationMs || 0);
    const tracks = seg?.tracks || [];
    const layers = tracks.length;
    const altTakeLayers = tracks.filter(
      (t) => availableTakes(t, media).length > 1,
    ).length;
    const bpm = displayBpm(id, nodes);
    const markers = toList(seg?.markers?.AkMusicMarkerWwise)
      .map((m) => (m?.pMarkerName || "").trim())
      .filter((name) => name && !/^(entry|exit)\b/i.test(name));
    const bank = seg?.bank || node?.bank || "";
    const shortBank = shortBankName(bank);
    const draftKey = JSON.stringify([cueId, id]);
    const draft = drafts.get(draftKey);
    const hasDraft = Boolean(
      draft?.custom &&
        (Object.keys(draft.levels || {}).length ||
          Object.keys(draft.takes || {}).length ||
          (draft.mutes || []).length ||
          draft.master),
    );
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
      savedCount: savedByBase.get(id) || 0,
      hasDraft,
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

export function filterVariations(items, filter = {}) {
  const query = (filter.query || "").trim().toLowerCase();
  const bank = filter.bank || "";
  const length = filter.length || "";
  const layers = filter.layers || "";
  const onlySaved = Boolean(filter.onlySaved);
  const sort = filter.sort || "index";

  let result = items.filter((item) => {
    if (bank && item.bank !== bank) return false;
    if (onlySaved && !item.savedCount && !item.hasDraft) return false;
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
        if (String(item.number) !== query && !item.id.includes(query)) return false;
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

export function adjacentVariation(choices, currentId, delta) {
  if (choices.length < 2) return null;
  const idx = choices.indexOf(currentId);
  const start = idx >= 0 ? idx : 0;
  return choices[(start + delta + choices.length) % choices.length];
}

export function randomVariation(choices, currentId, rand = Math.random) {
  if (choices.length < 2) return null;
  const idx = choices.indexOf(currentId);
  const offset = 1 + Math.floor(rand() * (choices.length - 1));
  return choices[((idx >= 0 ? idx : 0) + offset) % choices.length];
}

export function createNavHistory(limit = 50) {
  let entries = [];
  let index = -1;

  return {
    visit(entry) {
      if (!entry?.cueId) return;
      if (index >= 0 && entries[index].cueId === entry.cueId) {
        entries[index] = { ...entries[index], ...entry };
        return;
      }
      entries = entries.slice(0, index + 1);
      entries.push({ ...entry });
      if (entries.length > limit) entries.shift();
      index = entries.length - 1;
    },
    updateCurrent(patch) {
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
