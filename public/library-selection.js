import { localRecordingReader, recordingBlob } from "./recording-source.js";
// The Library's selection: the cue, its choices and the segment open, the
// per-[cue, segment] mix drafts, the takes playing, the cue/version history,
// and the view state that resets with them (Versions filter and search,
// shared-cue groups, the mix bar's unlinked list). `catalog` is a live view
// { cues, nodes, segments, baseline, audioAvailable }; resolve/impliedFor/
// takes are the Library's lookups bound to the catalog.
import { createNavHistory, emptyVariationFilter } from "./variation-state.js";
import { matchingCues } from "./other-cues.js";
import { directPart } from "./library-resolve.js";

export function createLibrarySelection({
  catalog,
  getPlayer,
  resolve,
  impliedFor,
  takes,
  playback,
  makeAudio = () => new Audio(),
  onSegment,
  onSelectCue,
  onChange,
  onStatus,
}) {
  let selected,
    segment,
    variants = {},
    metadata,
    draft,
    choices = [],
    sharedQuery = "",
    unlinkedOpen = false,
    sharedCache = { key: "", groups: [] };
  const navHistory = createNavHistory(50);
  const expandedShared = new Set();
  const varFilter = emptyVariationFilter();
  const drafts = new Map();

  function getSharedCues() {
    if (!selected || !segment) return [];
    const key = `${selected.id}\0${segment.id}`;
    if (sharedCache.key !== key) {
      sharedCache = {
        key,
        groups: matchingCues(segment, catalog.cues, resolve, choices, catalog.nodes),
      };
    }
    return sharedCache.groups;
  }

  function navigateHistory(dir) {
    const entry = dir < 0 ? navHistory.back() : navHistory.forward();
    if (!entry) return;
    const target = catalog.cues.find((q) => q.id === entry.cueId);
    if (!target) return;
    const varId = target.choices.includes(entry.segmentId)
      ? entry.segmentId
      : target.choices[0];
    choose(target, varId, { recordHistory: false });
  }

  function resetVarFilter() {
    Object.assign(varFilter, emptyVariationFilter());
  }

  function choose(
    q,
    variation = q.choices[0],
    { recordHistory = true, autoPlay = true } = {},
  ) {
    const wasPlaying = Boolean(
      autoPlay && catalog.audioAvailable && playback.running(),
    );
    playback.stop();
    selected = q;
    metadata = null;
    unlinkedOpen = false;
    sharedQuery = "";
    expandedShared.clear();
    sharedCache = { key: "", groups: [] };
    resetVarFilter();
    choices = q.choices;
    if (recordHistory) {
      const varIdx = q.choices.indexOf(variation);
      navHistory.visit({
        cueId: q.id,
        segmentId: variation,
        cueName: q.name,
        number: varIdx >= 0 ? varIdx + 1 : 1,
        total: q.choices.length,
      });
    }
    setSegment(variation, { renderNow: !wasPlaying, from: catalog.baseline });
    if (catalog.audioAvailable && !segment && q.audio) {
      // A cue with only a recording: its segment once the duration is known.
      const audio = makeAudio();
      audio.preload = "metadata";
      metadata = new Promise((ready) => {
        audio.onerror = () => ready(false);
        audio.onloadedmetadata = () => {
          if (selected !== q || !Number.isFinite(audio.duration))
            return ready(false);
          const id = "file:" + q.audio;
          catalog.segments.set(id, directPart(id, q.audio, audio.duration));
          catalog.segments.get(id).id = id;
          choices = q.choices = [id];
          setSegment(id);
          ready(true);
        };
      });
      if (localRecordingReader) {
        recordingBlob(q.audio).then(blob => {
          const url = URL.createObjectURL(blob);
          audio.addEventListener("loadedmetadata", () => URL.revokeObjectURL(url), { once: true });
          audio.addEventListener("error", () => URL.revokeObjectURL(url), { once: true });
          audio.src = url;
        }).catch(() => audio.onerror());
      } else audio.src = "/data/" + q.audio;
    }
    onSelectCue(q);
    onStatus("");
    if (wasPlaying && (segment || metadata)) {
      playback.play(0).catch((e) => onStatus(e.message));
    } else if (wasPlaying) {
      onChange();
    }
  }

  function setSegment(id, { renderNow = true, from = getPlayer().sync } = {}) {
    segment = id ? resolve(id) : null;
    expandedShared.clear();
    sharedQuery = "";
    sharedCache = { key: "", groups: [] };
    if (selected && id) {
      const varIdx = choices.indexOf(id);
      navHistory.updateCurrent({
        segmentId: id,
        number: varIdx >= 0 ? varIdx + 1 : 1,
        total: choices.length,
      });
    }
    // Opening an entry puts the game where it plays, so "… · Combat" starts
    // with combat set and its combat-only layers audible.
    const implied = id && impliedFor(id, from);
    const player = getPlayer();
    if (implied && JSON.stringify(implied) !== JSON.stringify(player.sync))
      player.gameSync(implied);
    playback.setPosition(0);
    onSegment(selected, id);
    const key = JSON.stringify([selected.id, id]);
    draft = drafts.get(key) ?? {
      levels: {},
      takes: {},
      mutes: [],
      master: 0,
      custom: false,
    };
    drafts.set(key, draft);
    variants = takes(segment, draft);
    if (catalog.audioAvailable && segment) playback.cue?.();
    if (renderNow) onChange();
  }

  return {
    get selected() {
      return selected;
    },
    get segment() {
      return segment;
    },
    get choices() {
      return choices;
    },
    get metadata() {
      return metadata;
    },
    get draft() {
      return draft;
    },
    get drafts() {
      return drafts;
    },
    get variants() {
      return variants;
    },
    setVariants(next) {
      variants = next;
    },
    get history() {
      return navHistory;
    },
    get sharedQuery() {
      return sharedQuery;
    },
    setSharedQuery(query) {
      sharedQuery = query;
    },
    get expandedShared() {
      return expandedShared;
    },
    get varFilter() {
      return varFilter;
    },
    get unlinkedOpen() {
      return unlinkedOpen;
    },
    setUnlinkedOpen(open) {
      unlinkedOpen = open;
    },
    getSharedCues,
    navigateHistory,
    choose,
    setSegment,
  };
}
