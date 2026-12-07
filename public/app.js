import {
  renderVariationPanel,
  renderVersionsPane,
  renderMixBar,
  renderRepairBanner,
  openSaveVariation,
} from "./variation-view.js";
import { adjacentVariation, createNavHistory } from "./variation-state.js";
import { TransportPosition } from "./transport.js";
import { mixerStrip } from "./mixer-view.js";
import { transportView } from "./transport-view.js";
import { libraryDiff } from "./index-snapshot.js";
import { renderLibrary, selectLibraryCue } from "./library-view.js";
import { renderTimeline } from "./parts-view.js";
import {
  availableTakes,
  selectedTakes,
  mixSettings,
  setLevel,
  toggleMute,
  toggleSolo,
  setTake,
  reassignLayer,
  resetDraft,
} from "./mix-state.js";
import { savedMixes, storeMix, deleteMix } from "./variations.js";
import { download, openDownload } from "./downloads.js";
import { buildLibrary, switchPathNames } from "./library.js";
import { Player, authoredDb, peak } from "./engine.js";
import { followSwitches, parameterValue, syncAt, withParameterGlides } from "./wwise.js";
import { gameSyncView } from "./game-sync-view.js";
import { matchingCues } from "./other-cues.js";
import { resolve as resolveMusic } from "./music-logic.js";
import {
  impliedSync,
  initialSync,
  startEvents,
  switchPath,
} from "./music-advisor.js";
import { MusicHost } from "./music-host.js";
import { MusicSession } from "./music-session.js";
import { createLiveView } from "./live-view.js";
import { createAutosave } from "./live-autosave.js";
import { $, el, status, clock, typingTarget } from "./ui.js";

const get = async (name) => {
  const r = await fetch("/data/" + name);
  if (!r.ok)
    throw Error(
      "Catalog unavailable. Set SC_MUSIC_CATALOG or run npm run extract.",
    );
  return r.json();
};

let cues,
  media,
  nodes,
  segments,
  player,
  selected,
  segment,
  variants = {},
  solos = new Set(),
  records = [],
  loadedId = "",
  metadata,
  draft,
  busy = false,
  choices = [],
  audition = null,
  activeRun = 0,
  timelineOpen = true,
  paneOpen = false,
  paneTab = "cue",
  sharedQuery = "",
  unlinkedOpen = false,
  repair = null,
  events = [],
  baseline = { groups: {}, parameters: {} },
  audioAvailable = true,
  changes = new Map(),
  liveMode = false,
  live = null;

const navHistory = createNavHistory(50);
const expandedShared = new Set();
let sharedCache = { key: "", groups: [] };

let toggleSidebarFn = null;
const PANE_OPEN_KEY = "sc-music-versions-open";
const PANE_TAB_KEY = "sc-music-versions-tab";

function loadPanePrefs() {
  try {
    paneOpen = localStorage.getItem(PANE_OPEN_KEY) === "1";
    const savedTab = localStorage.getItem(PANE_TAB_KEY);
    if (savedTab === "cue" || savedTab === "shared") paneTab = savedTab;
  } catch {}
}

function savePanePrefs() {
  try {
    localStorage.setItem(PANE_OPEN_KEY, paneOpen ? "1" : "0");
    localStorage.setItem(PANE_TAB_KEY, paneTab);
  } catch {}
}

function applyVersionsPaneState() {
  const open = paneOpen && Boolean(segment);
  $("#workspace")?.classList.toggle("versions-open", open);
  const pane = $("#versions-pane");
  if (pane) pane.inert = !open;
}

function getSharedCues() {
  if (!selected || !segment) return [];
  const key = `${selected.id}\0${segment.id}`;
  if (sharedCache.key !== key) {
    sharedCache = {
      key,
      groups: matchingCues(segment, cues, resolve, choices, nodes),
    };
  }
  return sharedCache.groups;
}

function openVersionsPane(tab) {
  if (paneOpen && paneTab === tab) {
    paneOpen = false;
  } else {
    paneOpen = true;
    paneTab = tab;
  }
  savePanePrefs();
  applyVersionsPaneState();
  render();
  if (paneOpen && paneTab === "cue") {
    $("#versions-pane .var-row:has(:checked)")?.scrollIntoView({ block: "nearest" });
  }
}

function closeVersionsPane() {
  if (!paneOpen) return;
  paneOpen = false;
  savePanePrefs();
  applyVersionsPaneState();
  render();
}

function navigateHistory(dir) {
  const entry = dir < 0 ? navHistory.back() : navHistory.forward();
  if (!entry) return;
  const target = cues.find((q) => q.id === entry.cueId);
  if (!target) return;
  const varId = target.choices.includes(entry.segmentId)
    ? entry.segmentId
    : target.choices[0];
  choose(target, varId, { recordHistory: false });
}

const varFilter = {
  query: "",
  bank: "",
  layers: "",
  length: "",
  sort: "index",
  onlySaved: false,
};

const cursor = new TransportPosition();
const drafts = new Map();

function stop() {
  cursor.position = 0;
  busy = false;
  activeRun++;
  player?.stop();
  if (audition) {
    audition.pause();
    audition = null;
  }
  status("Stopped");
  if (selected) render();
}

function directPart(id, path, duration) {
  return {
    id: "part:" + id,
    durationMs: duration * 1000,
    tracks: [
      {
        id,
        clips: [
          {
            sourceID: id,
            audio: path,
            trackID: "0",
            fPlayAt: 0,
            fBeginTrimOffset: 0,
            fEndTrimOffset: 0,
            fSrcDuration: duration * 1000,
          },
        ],
      },
    ],
  };
}

function resolve(id) {
  if (segments.has(id)) return segments.get(id);
  const i = id.replace(/^part:/, "");
  return media[i]
    ? directPart(i, media[i].audio, media[i].durationSeconds)
    : null;
}

function browse() {
  renderLibrary(cues, selected, choose, records, changes, $("#added-only").checked);
}

function resetVarFilter() {
  varFilter.query = "";
  varFilter.bank = "";
  varFilter.layers = "";
  varFilter.length = "";
  varFilter.sort = "index";
  varFilter.onlySaved = false;
}

function choose(
  q,
  variation = q.choices[0],
  { recordHistory = true, autoPlay = true } = {},
) {
  const wasPlaying = Boolean(
    autoPlay &&
      audioAvailable &&
      (player.current || player.loopVoice || audition || busy),
  );
  stop();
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
  setSegment(variation, { renderNow: !wasPlaying, from: baseline });
  if (audioAvailable && !segment && q.audio) {
    const audio = new Audio();
    audio.preload = "metadata";
    metadata = new Promise((ready) => {
      audio.onerror = () => ready(false);
      audio.onloadedmetadata = () => {
        if (selected !== q || !Number.isFinite(audio.duration))
          return ready(false);
        const id = "file:" + q.audio;
        segments.set(id, directPart(id, q.audio, audio.duration));
        segments.get(id).id = id;
        choices = q.choices = [id];
        setSegment(id);
        ready(true);
      };
    });
    audio.src = "/data/" + q.audio;
  }
  selectLibraryCue(q);
  status("");
  if (wasPlaying && (segment || metadata)) {
    play(0).catch((e) => status(e.message));
  } else if (wasPlaying) {
    render();
  }
}

// The game situation that plays this segment, worked out from the switch
// values on the way down to it; null when no situation reaches it.
function impliedFor(id, from) {
  if (!player.settings?.names || !segments.has(id) || !nodes[id]) return null;
  const next = impliedSync(id, nodes, from, player.settings),
    chain = switchPath(id, nodes),
    target = resolveMusic(chain[0], nodes, next, player.settings).target;
  return chain.includes(target) ? next : null;
}

function setSegment(id, { renderNow = true, from = player.sync } = {}) {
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
  if (implied && JSON.stringify(implied) !== JSON.stringify(player.sync))
    player.gameSync(implied);
  cursor.position = 0;
  solos.clear();
  loadedId = "";
  const key = JSON.stringify([selected.id, id]);
  draft = drafts.get(key) ?? {
    levels: {},
    takes: {},
    mutes: [],
    master: 0,
    custom: false,
  };
  drafts.set(key, draft);
  variants = takes();
  if (renderNow) render();
}

async function listen(path) {
  stop();
  const run = activeRun;
  audition = new Audio("/data/" + path);
  audition.onloadedmetadata = () => {
    if (run === activeRun) render();
  };
  audition.onended = () => {
    if (run === activeRun) {
      audition = null;
      status("Playback finished");
      render();
    }
  };
  try {
    await audition.play();
  } catch (error) {
    if (run !== activeRun) return;
    audition = null;
    render();
    throw error;
  }
  if (run === activeRun) {
    render();
    status("Auditioning recording");
  }
}

function takes(
  base = segment,
  settings = draft,
  customTakes = settings?.custom,
) {
  // Switch tracks play the take the game state selects unless a mix pins one.
  return followSwitches(
    selectedTakes(base, media, settings, customTakes),
    base,
    nodes,
    syncAt(player.sync, player.ctx?.currentTime ?? 0),
    player.settings,
    customTakes ? settings?.takes : null,
  );
}

// The listener moved a state or game parameter. Playing layers follow it on
// their own; a switch track that lands on another take needs a restart (or a
// desk/timeline refresh while paused so the new take is shown right away).
function applyGameSync(next, redraw = false) {
  if (player.current)
    next = withParameterGlides(player.sync, next, player.settings, player.ctx.currentTime);
  player.gameSync(next);
  refreshParameterRails();
  const takesChanged = applyMix(draft.custom);
  if (redraw) render();
  else {
    if (takesChanged && !(player.current || busy)) refreshTakesViews();
    refreshLayerLevels();
  }
}

function currentMix() {
  return mixSettings(draft, draft.custom, solos);
}

function elapsed() {
  return cursor.elapsed(player.current, player.ctx?.currentTime);
}

async function play(at = cursor.position) {
  stop();
  cursor.position = at;
  busy = true;
  const run = activeRun;
  status("Loading layers…");
  render();
  try {
    if (!segment && metadata) {
      const ready = await metadata;
      if (run !== activeRun) return;
      if (!ready) throw Error("Recording metadata unavailable");
    }
    if (!segment) return;
    if (at >= segment.durationMs / 1000) at = 0;
    await player.play(segment, variants, at, currentMix());
    if (run === activeRun) {
      player.mix(currentMix());
      status("Playing");
    }
  } finally {
    if (run === activeRun) {
      busy = false;
      render();
    }
  }
}

function pause() {
  const at = elapsed();
  stop();
  cursor.position = at;
  render();
  status("Paused");
}

function applyMix(mode = true) {
  draft.custom = mode;
  const next = takes(),
    changed = JSON.stringify(next) !== JSON.stringify(variants);
  variants = next;
  if (changed && (player.current || busy)) {
    play(elapsed()).catch((e) => status(e.message));
    return true;
  }
  player.mix(currentMix());
  return changed;
}

const parameterDisplays = new Map();
function refreshParameterRails() {
  const actual = syncAt(player.sync, player.ctx?.currentTime ?? 0);
  for (const [id, display] of parameterDisplays)
    display(parameterValue(id, player.sync, player.settings), parameterValue(id, actual, player.settings));
}
const layerDisplays = new Map();
function refreshLayerLevels() {
  if (!layerDisplays.size) return;
  const mix = currentMix(), position = elapsed();
  for (const [track, display] of layerDisplays) {
    const id = track.id;
    display(
      player.layerDb(segment, track, variants[id], position, mix),
      draft.custom,
      draft.levels[id] ?? authoredDb(id, nodes),
    );
  }
}

function strip(label, track, id) {
  const master = id === null;
  const base = master ? 0 : authoredDb(id, nodes);
  const level = draft.custom
    ? master
      ? draft.master
      : (draft.levels[id] ?? base)
    : base;
  const layerTakes = master ? [] : availableTakes(track, media);
  return mixerStrip(label, id, {
    base,
    level,
    registerLevel: (display) => layerDisplays.set(track, display),
    custom: draft.custom,
    muted: draft.mutes.includes(id),
    solo: solos.has(id),
    takes: layerTakes,
    activeTake: master ? undefined : (variants[id] ?? layerTakes[0]),
    onTake: master
      ? null
      : (takeId) => {
          setTake(draft, id, takeId);
          applyMix();
          render();
        },
    onLevel: (v) => {
      setLevel(draft, id, v);
      applyMix();
      syncMode();
      refreshLayerLevels();
    },
    onReset: () => {
      if (!draft.custom) return;
      setLevel(draft, id, undefined);
      applyMix();
      syncMode();
      refreshLayerLevels();
    },
    onLevelCommit: refreshMixBar,
    onMute: () => {
      toggleMute(draft, id);
      applyMix();
    },
    onSolo: () => {
      toggleSolo(solos, id);
      applyMix();
    },
    refresh: render,
  });
}

function syncMode() {
  const gameNote = $("#detail .game-sync-note");
  if (gameNote) gameNote.hidden = draft.custom;
  // The Version Manager's open button also carries data-mode.
  for (const b of document.querySelectorAll(".seg-btn[data-mode]")) {
    const on = (b.dataset.mode === "custom") === draft.custom;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  }
}

function buildRecord(name, id, target, base) {
  return {
    tracks: base.tracks.map((t) => t.id),
    id: id ?? crypto.randomUUID(),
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

function saveMixAsNew() {
  const target = selected,
    base = segment;
  openSaveVariation({
    title: "Save mix",
    initialName: "",
    initialId: "",
    isCurrent: () => target === selected && base === segment,
    lookup: (name) =>
      records.find((r) => r.cue === target.id && r.name === name),
    async save(name) {
      const record = buildRecord(name, null, target, base);
      await storeMix(record);
      records = await savedMixes();
      repair = null;
      loadedId = record.id;
      browse();
      render();
      status("Saved " + name);
    },
  });
}

async function updateLoadedMix(record) {
  const target = selected, base = segment;
  const updated = buildRecord(record.name, record.id, selected, segment);
  await storeMix(updated);
  records = await savedMixes();
  if (selected !== target || segment !== base || loadedId !== record.id) return;
  repair = null;
  loadedId = updated.id;
  browse();
  render();
  status("Updated " + updated.name);
}

function renameLoadedMix(record) {
  openSaveVariation({
    title: "Rename mix",
    initialName: record.name,
    initialId: record.id,
    isCurrent: () => loadedId === record.id,
    lookup: (name) =>
      records.find(
        (r) => r.id !== record.id && r.cue === record.cue && r.name === name,
      ),
    async save(name) {
      await storeMix({ ...record, name });
      records = await savedMixes();
      if (repair?.id === record.id) repair = { ...record, name };
      browse();
      render();
      status("Renamed to " + name);
    },
  });
}

async function deleteSavedMix(record) {
  await deleteMix(record.id);
  records = await savedMixes();
  if (loadedId === record.id) loadedId = "";
  if (repair?.id === record.id) repair = null;
  browse();
  render();
  status("Deleted " + record.name);
}

function loadRecord(r) {
  const wasPlaying = Boolean(
    player.current || player.loopVoice || audition || busy,
  );
  const target = cues.find((q) => q.id === r.cue);
  const switchedCue = Boolean(target && target !== selected);
  if (switchedCue) choose(target, target.choices[0], { autoPlay: false });
  if (!target || !segment || !choices.includes(r.base)) {
    status(
      `Segment ${r.base} is unavailable. Choose a replacement and rebase "${r.name}".`,
    );
    loadedId = r.id;
    repair = r;
    render();
    return;
  }
  repair = null;
  const at = !switchedCue && segment.id === r.base ? elapsed() : 0;
  stop();
  setSegment(r.base, { renderNow: false });
  Object.assign(draft, {
    levels: { ...r.mix.levels }, takes: { ...r.mix.takes },
    mutes: [...(r.mix.mutes ?? [])], master: Number(r.mix.master) || 0,
  });
  draft.sourceTracks = [...(r.tracks || [])];
  draft.custom = true;
  loadedId = r.id;
  solos.clear();
  variants = takes();
  cursor.position = at;
  render();
  status("Loaded " + r.name);
  if (wasPlaying) play(at).catch((e) => status(e.message));
}

async function rebase(r) {
  const target = selected, base = segment;
  const record = {
    ...r,
    cue: selected.id,
    cueName: selected.name,
    base: segment.id,
  };
  await storeMix(record);
  records = await savedMixes();
  if (repair !== r || selected !== target || segment !== base) return;
  repair = null;
  browse();
  loadRecord(record);
}

function downloadSelection() {
  const part = segment?.id.startsWith("part:")
    ? media[segment.id.slice(5)]
    : null;
  const rawPath = draft.custom ? null : selected.audio || part?.audio;
  if (!rawPath && !segment) return status("Select a variation with audio to download.");
  openDownload({
    name:
      records.find((r) => r.id === loadedId)?.name ||
      selected.name +
        (choices.length > 1
          ? " - Variation " + (choices.indexOf(segment?.id) + 1)
          : ""),
    path: rawPath,
    channels: rawPath ? part?.channels : undefined,
    segment,
    media,
    nodes,
    variants: { ...variants },
    mix: structuredClone(currentMix()),
    settings: player.settings,
    sync: structuredClone(player.sync),
    prepared:
      player.last?.key === JSON.stringify([segment?.id, variants])
        ? player.last.prepared
        : null,
  });
}

function seekTo(seconds) {
  if (audition) {
    if (Number.isFinite(audition.duration))
      audition.currentTime = Math.min(audition.duration, Math.max(0, seconds));
    return;
  }
  cursor
    .seek(seconds, player.current || busy, play)
    ?.catch((e) => status(e.message));
  updatePlayheads(seconds);
  refreshLayerLevels();
}

function updatePlayheads(seconds) {
  const dur = (segment?.durationMs || 0) / 1000;
  const pct = dur > 0 ? Math.min(100, Math.max(0, (seconds / dur) * 100)) : 0;
  for (const ph of document.querySelectorAll(".playhead")) {
    ph.style.left = pct + "%";
  }
}

function buildMixBar() {
  return renderMixBar({
    selected,
    segment,
    choices,
    draft,
    records,
    cues,
    loadedId,
    unlinkedOpen,
    onToggleUnlinked: (open) => {
      unlinkedOpen = open;
      render();
    },
    onMode: (mode) => {
      applyMix(mode);
      render();
    },
    onReset: () => {
      resetDraft(draft);
      loadedId = "";
      repair = null;
      solos.clear();
      applyMix(false);
      render();
      status("Restored Original mix");
    },
    onSaveNew: saveMixAsNew,
    onUpdateLoaded: updateLoadedMix,
    onLoadRecord: loadRecord,
    onRenameRecord: renameLoadedMix,
    onDeleteRecord: deleteSavedMix,
  });
}

function buildDesk() {
  layerDisplays.clear();
  const desk = el("div", "", "mix-desk");
  segment.tracks.forEach((t, i) => desk.append(strip("L" + (i + 1), t, t.id)));
  desk.append(strip("Master", null, null));
  return desk;
}

function buildTimeline() {
  return renderTimeline({
    audioAvailable,
    segment,
    media,
    variants,
    name: selected.name,
    position: elapsed(),
    open: timelineOpen,
    onToggleOpen: (open) => {
      timelineOpen = open;
      render();
    },
    onSeek: seekTo,
    listen,
    loop: async (id) => {
      stop();
      const run = activeRun;
      busy = true;
      render();
      try {
        await player.loop(id, currentMix());
      } finally {
        if (run === activeRun) {
          busy = false;
          render();
        }
      }
      if (run !== activeRun) return;
      status("Looping " + id);
    },
  });
}

function refreshTakesViews() {
  if (!selected || !segment) return;
  const currentDesk = $("#detail .mix-desk");
  const mixLeft = currentDesk?.scrollLeft ?? 0;
  if (currentDesk) {
    const nextDesk = buildDesk();
    currentDesk.replaceWith(nextDesk);
    if (mixLeft) {
      void nextDesk.offsetWidth;
      nextDesk.scrollLeft = mixLeft;
    }
  }
  const currentTimeline = $("#detail .timeline-section");
  if (currentTimeline) currentTimeline.replaceWith(buildTimeline());
}

function refreshMixBar() {
  if (!selected || !segment) return;
  const current = $("#detail .mix-section");
  if (current) current.replaceWith(buildMixBar());
  else render();
}

function render() {
  parameterDisplays.clear();
  layerDisplays.clear();
  const panel = $("#detail");
  const deskEl = $("#desk");
  const versionsPane = $("#versions-pane");
  const deskTop = deskEl?.scrollTop ?? 0;
  const mixLeft = panel.querySelector(".mix-desk")?.scrollLeft ?? 0;
  const activeEl = document.activeElement;
  const focusedSearchClass = activeEl?.classList?.contains("var-search")
    ? "var-search"
    : activeEl?.classList?.contains("shared-search")
      ? "shared-search"
      : null;
  const searchSel = focusedSearchClass
    ? [activeEl.selectionStart, activeEl.selectionEnd]
    : null;

  if (!selected) {
    panel.replaceChildren();
    versionsPane?.replaceChildren();
    applyVersionsPaneState();
    return;
  }

  const shared = segment ? getSharedCues() : [];
  const historyProps = {
    canBack: navHistory.canBack(),
    canForward: navHistory.canForward(),
    previous: navHistory.previous(),
    next: navHistory.next(),
    onBack: () => navigateHistory(-1),
    onForward: () => navigateHistory(1),
  };

  const frag = document.createDocumentFragment();
  const auditionDuration =
    audition && Number.isFinite(audition.duration) ? audition.duration : 0;
  frag.append(
    transportView(selected, segment, {
      audioAvailable,
      position: audition ? audition.currentTime : elapsed(),
      duration: audition
        ? auditionDuration
        : (player.loopVoice?.duration ?? (segment?.durationMs || 0) / 1000),
      running: Boolean(player.current || player.loopVoice || audition || busy),
      auditioning: Boolean(audition),
      onShowTracks: () => toggleSidebarFn?.(false),
      onToggle: () =>
        player.loopVoice || audition
          ? stop()
          : player.current || busy
            ? pause()
            : play(),
      looping: Boolean(player.loopVoice),
      onStop: stop,
      onSeek: seekTo,
      onDownload: downloadSelection,
    }),
  );

  const varPanel = renderVariationPanel({
    choices,
    segment,
    cueId: selected.id,
    resolve,
    nodes,
    media,
    records,
    drafts,
    paneOpen,
    paneTab,
    sharedCount: shared.length,
    history: historyProps,
    onOpenPane: openVersionsPane,
    onSelect: selectVariation,
  });
  if (segment) {
    frag.append(buildMixBar());
    if (varPanel) frag.append(varPanel);

    const repairBanner = renderRepairBanner({
      segment,
      draft,
      media,
      repair,
      onRebase: rebase,
      onReassign(id, dest) {
        reassignLayer(draft, id, dest);
        applyMix();
        render();
        status("Reassigned layer — update or save mix to keep.");
      },
      onTake(track, id) {
        setTake(draft, track, id);
        applyMix();
        render();
        status("Cleared missing take — update or save mix to keep.");
      },
    });
    if (repairBanner) frag.append(repairBanner);

    const gameState = gameSyncView(segment, {
      custom: draft.custom,
      nodes,
      settings: player.settings,
      sync: player.sync,
      baseline: impliedFor(segment.id, baseline) ?? baseline,
      onChange: applyGameSync,
      registerParameter: (id, display) => parameterDisplays.set(id, display),
      onPlayInMusicLogic: live?.playFromLibrary ?? null,
      canPlayInMusicLogic: (sync) =>
        Boolean(live?.session?.libraryStart(segment.id, sync)),
    });
    if (gameState) frag.append(gameState);
    refreshParameterRails();

    frag.append(buildDesk(), buildTimeline());
  }

  panel.replaceChildren(frag);
  applyVersionsPaneState();
  if (versionsPane) {
    if (paneOpen && segment) {
      renderVersionsPane(versionsPane, {
        choices,
        segment,
        cueId: selected.id,
        resolve,
        nodes,
        media,
        records,
        drafts,
        tab: paneTab,
        shared,
        sharedQuery,
        expandedShared,
        filter: varFilter,
        onSelectTab: (tab) => {
          if (paneTab === tab) return;
          paneTab = tab;
          savePanePrefs();
          render();
        },
        onClose: closeVersionsPane,
        onSelect: selectVariation,
        onOpenCue: (cue, versionId) => choose(cue, versionId),
        onSharedQuery: (q) => {
          sharedQuery = q;
        },
      });
    } else {
      versionsPane.replaceChildren();
    }
  }
  refreshLayerLevels();
  const nextMix = panel.querySelector(".mix-desk");
  if (nextMix && mixLeft) {
    void nextMix.offsetWidth;
    nextMix.scrollLeft = mixLeft;
  }
  if (deskEl && deskTop) {
    void deskEl.offsetHeight;
    deskEl.scrollTop = deskTop;
  }
  if (searchSel && focusedSearchClass) {
    const nextSearch = versionsPane?.querySelector("." + focusedSearchClass);
    if (nextSearch) {
      nextSearch.focus();
      nextSearch.setSelectionRange(searchSel[0], searchSel[1]);
    }
  }
  updateMediaSession();
}

function updateMediaSession() {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  const session = navigator.mediaSession;
  if (liveMode && live?.session) {
    const snap = live.session.snapshot();
    const title = snap.current?.name || "Music Logic";
    if (typeof MediaMetadata !== "undefined")
      session.metadata = new MediaMetadata({
        title,
        artist: "Star Citizen",
        album: "Music Logic",
      });
    session.playbackState =
      snap.phase === "playing"
        ? "playing"
        : snap.phase === "paused"
          ? "paused"
          : "none";
    return;
  }
  if (!selected) {
    session.playbackState = "none";
    return;
  }
  const versionSuffix =
    choices.length > 1 && segment
      ? ` (#${choices.indexOf(segment.id) + 1})`
      : "";
  if (typeof MediaMetadata !== "undefined")
    session.metadata = new MediaMetadata({
      title: selected.name + versionSuffix,
      artist: "Star Citizen",
      album: [...selected.locations].join(" · ") || "Music Library",
    });
  session.playbackState =
    player?.current || player?.loopVoice || audition || busy
      ? "playing"
      : cursor.position > 0
        ? "paused"
        : "none";
}

function setupMediaSession() {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  const session = navigator.mediaSession;
  const set = (action, fn) => {
    try {
      session.setActionHandler(action, fn);
    } catch {}
  };
  set("play", () => {
    if (!audioAvailable) return;
    if (liveMode) {
      if (live?.session?.phase !== "playing")
        live?.session?.playPause()?.catch((e) => status(e.message));
    } else if (selected && !(player?.current || player?.loopVoice || audition || busy)) {
      play().catch((e) => status(e.message));
    }
  });
  set("pause", () => {
    if (liveMode) {
      live?.session?.pause()?.catch((e) => status(e.message));
    } else if (player?.loopVoice || audition) {
      stop();
    } else if (player?.current || busy) {
      pause();
    }
  });
  set("stop", () => {
    if (liveMode) live?.session?.stop();
    else stop();
  });
  set("previoustrack", () => {
    if (!liveMode && choices.length > 1 && segment)
      selectVariation(adjacentVariation(choices, segment.id, -1));
  });
  set("nexttrack", () => {
    if (!liveMode && choices.length > 1 && segment)
      selectVariation(adjacentVariation(choices, segment.id, 1));
  });
}

async function changeVariation(id) {
  if (!id || !segment || segment.id === id) return;
  if (player.current || busy) {
    setSegment(id, { renderNow: false });
    await play(0);
  } else {
    stop();
    setSegment(id);
    status("");
  }
}

// Entry point for every UI caller: plain click and key handlers have no catch.
function selectVariation(id) {
  return changeVariation(id).catch((err) => status(err.message));
}

function setupSidebar() {
  const workspace = $("#workspace");
  const sidebar = $("#sidebar");
  const collapseBtn = $("#sidebar-collapse");
  const divider = $("#sidebar-divider");
  const versions = $("#versions-pane");
  const widthKey = "sc-music-sidebar-width";
  const maxWidth = () => Math.max(160, workspace.clientWidth - versions.offsetWidth - 360);
  const resize = (width) => {
    workspace.style.setProperty("--sidebar-width", Math.min(maxWidth(), Math.max(160, width)) + "px");
  };
  const saveWidth = () => {
    try { localStorage.setItem(widthKey, String(sidebar.offsetWidth)); } catch {}
  };
  try {
    const saved = Number(localStorage.getItem(widthKey));
    if (Number.isFinite(saved) && saved >= 160)
      workspace.style.setProperty("--sidebar-width", saved + "px");
  } catch {}
  divider.setAttribute("aria-valuemin", 160);
  const observer = new ResizeObserver(() => {
    divider.setAttribute("aria-valuemax", maxWidth());
    divider.setAttribute("aria-valuenow", sidebar.offsetWidth);
  });
  for (const element of [workspace, sidebar, versions]) observer.observe(element);
  let grabOffset = 0;
  divider.onpointerdown = (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    grabOffset = event.clientX - sidebar.offsetWidth;
    divider.setPointerCapture(event.pointerId);
    event.preventDefault();
    divider.focus();
  };
  divider.onpointermove = (event) => {
    if (divider.hasPointerCapture(event.pointerId)) resize(event.clientX - grabOffset);
  };
  divider.onlostpointercapture = saveWidth;
  divider.onkeydown = (event) => {
    if (event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    resize(sidebar.offsetWidth + (event.key === "ArrowRight" ? 16 : -16));
    saveWidth();
  };
  const key = "sc-music-sidebar-collapsed";
  const apply = (collapsed) => {
    workspace.classList.toggle("sidebar-collapsed", collapsed);
    if (sidebar) sidebar.inert = collapsed;
  };
  let collapsed = false;
  try {
    collapsed = localStorage.getItem(key) === "1";
  } catch {}
  apply(collapsed);

  const setCollapsed = (next) => {
    collapsed = typeof next === "boolean" ? next : !collapsed;
    try {
      localStorage.setItem(key, collapsed ? "1" : "0");
    } catch {}
    apply(collapsed);
  };
  if (collapseBtn) collapseBtn.onclick = () => setCollapsed(true);
  toggleSidebarFn = setCollapsed;
  return () => setCollapsed();
}

function showEmptyDesktop(message) {
  $("#mode-live").disabled = true;
  const wrap = el("div", "", "empty-state");
  wrap.append(
    el("h2", "No music library loaded"),
    el("p", message || "Add a Star Citizen installation or import a music index to begin."),
  );
  const open = el("button", "Manage versions", "primary");
  open.type = "button";
  open.onclick = () => $("#manage-versions")?.click();
  wrap.append(open);
  $("#detail")?.replaceChildren(wrap);
}

// Music Logic: the session plays through a host on a player of its own, so
// neither mode can disturb the other's voices; switching modes stops the one
// left.
function setupLive(catalog) {
  const refresh = () => {
    if (!live?.view || !liveMode) return;
    live.session.tick();
    live.view.update(live.session.snapshot());
    updateMediaSession();
  };
  // The session is kept across reloads: saved shortly after each thing the
  // listener does (once for a run of them, such as a slider drag), every few
  // seconds while it plays, and when the page is left.
  let storage;
  try { storage = window.localStorage; } catch {}
  const autosave = createAutosave(storage, catalog),
    keep = () => live?.session && autosave.save(live.session);
  let restored = false,
    soon;
  const keepSoon = () => {
    clearTimeout(soon);
    soon = setTimeout(keep, 400);
  };
  setInterval(() => live?.session?.phase === "playing" && keep(), 5000);
  window.addEventListener("pagehide", keep);
  document.addEventListener("visibilitychange", () => document.hidden && keep());
  const act =
    (fn) =>
    (...args) => {
      const after = () => (refresh(), keepSoon());
      try {
        const done = fn(...args);
        if (done?.then)
          done.then(after, (e) => (status(e.message), after()));
      } catch (e) {
        status(e.message);
      }
      after();
    };
  // The Library entry a piece belongs to, if it has one.
  const cueOf = new Map();
  const libraryCue = (id) => {
    if (!cueOf.has(id)) cueOf.set(id, cues.find((q) => q.choices?.includes(id)) ?? null);
    return cueOf.get(id);
  };
  function mount() {
    if (live) return;
    if (!player.settings?.names) {
      live = {};
      $("#live").replaceChildren(
        el(
          "p",
          "Music Logic needs game state data, which this catalog does not have. Export the catalog again with the current extractor (npm run extract) or use the desktop app.",
          "live-empty",
        ),
      );
      return;
    }
    const names = new Map(cues.map((q) => [q.id, q.name])),
      paths = switchPathNames(nodes, player.settings.names);
    // The host mixes with the game's state transitions and parameter
    // defaults, read from its player's settings.
    const livePlayer = new Player(media, nodes);
    livePlayer.settings = player.settings;
    const onError = (e) => console.error(e);
    const host = new MusicHost({
      player: livePlayer,
      nodes,
      segments,
      media,
      // Decoded audio kept ready for the options on offer: 1.5 GB where the
      // machine reports plenty of memory, a third of that otherwise.
      warmBytes: (navigator.deviceMemory >= 8 ? 1536 : 512) * 1024 * 1024,
      // Audio that fails to load is a line in the listener's log (only ever
      // reported once the session below exists).
      onNote: (text) => session.note("segment", text),
      onError,
    });
    const session = new MusicSession({
      host,
      nodes,
      segments,
      media,
      events,
      settings: player.settings,
      label: (id) => names.get(id) ?? paths(id).join(" · "),
      inLibrary: (id) => Boolean(libraryCue(id)),
      onError,
    });
    const c = session;
    const view = createLiveView({
      onBegin: act(() => c.begin()),
      onPlayPause: act(() => c.playPause()),
      onStop: act(() => c.stop()),
      onReset: act(() => c.reset()),
      onSaveLog: act(() => {
        const url = URL.createObjectURL(new Blob([c.saveLog()], { type: "application/json" }));
        download(url, "Music Logic log.json");
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }),
      onLoadLog: act(async (file) => {
        c.loadLog(await file.text());
        status("Loaded " + file.name);
      }),
      onDownload: act(() =>
        openDownload({
          name: "Music Logic log",
          // Rendered when the listener saves, from the log as it stands then.
          render: () => c.render().finally(refresh),
        }),
      ),
      onSeek: act((index, seconds) => c.seek(index, seconds)),
      onSeekLog: act((seconds) => c.seekLog(seconds)),
      onChoose: act((index, id, when) => c.choose(index, id, when)),
      onPoint: act((option) => c.point(option)),
      onAudition: act((index, id, when) => c.audition(index, id, when)),
      // The other way from "Play in Music Logic": the piece, in the Library,
      // with the game state it had in the log.
      onOpenInLibrary: act((index) => {
        const piece = c.libraryPiece(index),
          cue = piece && libraryCue(piece.segmentId);
        if (!cue) return;
        setMode(false);
        choose(cue, piece.segmentId, { autoPlay: false });
        applyGameSync(piece.sync, true);
      }),
      onCondition: act((group, value) => c.setCondition(group, value)),
      onParameter: act((id, value, gesture) => c.setParameter(id, value, gesture)),
      onUndo: act(() => c.undo()),
      onRedo: act(() => c.redo()),
      onInputTiming: act((when) => c.setInputTiming(when)),
      onStartEvent: act((id) => c.setStartEvent(id)),
    });
    const playFromLibrary = act(async () => {
      const route = c.libraryStart(segment.id, player.sync);
      if (!route) return;
      const start = { ...route, sync: structuredClone(player.sync) };
      setMode(true);
      await c.begin(start);
    });
    live = { session, host, view, player: livePlayer, playFromLibrary };
    $("#live").replaceChildren(view.element);
    restored = autosave.restore(session);
  }
  function setMode(on) {
    if (on === liveMode) return;
    liveMode = on;
    $("#mode-library").setAttribute("aria-pressed", String(!on));
    $("#mode-live").setAttribute("aria-pressed", String(on));
    $("#workspace").hidden = on;
    $("#live").hidden = !on;
    if (on) {
      stop();
      mount();
      status(restored ? "Restored last session" : "");
      restored = false;
    } else {
      live?.session?.pause().catch((e) => status(e.message));
      live?.session?.forget();
      status("");
    }
    refresh();
    updateMediaSession();
  }
  $("#mode-library").onclick = () => setMode(false);
  $("#mode-live").onclick = () => setMode(true);
  // Inspection handle for the desktop checks; read-only use.
  window.scMusic = {
    get session() {
      return live?.session;
    },
    get host() {
      return live?.host;
    },
    get livePlayer() {
      return live?.player;
    },
    get player() {
      return player;
    },
  };
  mount();
  return refresh;
}

function setupShortcuts(toggleSidebar) {
  window.addEventListener("keydown", (e) => {
    // The Library's keys belong to the Library; Music Logic has its own.
    if (liveMode) return;
    const dialogOpen = Boolean(document.querySelector("dialog[open]"));
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b" && !dialogOpen) {
      e.preventDefault();
      toggleSidebar();
      return;
    }
    if (e.altKey && e.key === "ArrowLeft" && !dialogOpen && navHistory.canBack()) {
      e.preventDefault();
      navigateHistory(-1);
      return;
    }
    if (e.altKey && e.key === "ArrowRight" && !dialogOpen && navHistory.canForward()) {
      e.preventDefault();
      navigateHistory(1);
      return;
    }
    if (e.key === "Escape" && paneOpen && !dialogOpen) {
      e.preventDefault();
      closeVersionsPane();
      return;
    }
    const active = document.activeElement,
      tag = active?.tagName;
    if (
      e.repeat ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      typingTarget(active) ||
      dialogOpen
    )
      return;
    if (e.code === "Space" && selected && audioAvailable) {
      // Space belongs to a focused button, summary, track or version row, or slider.
      if (tag === "BUTTON" || tag === "INPUT" || tag === "SUMMARY") return;
      e.preventDefault();
      if (player.loopVoice || audition) stop();
      else if (player.current || busy) pause();
      else play().catch((err) => status(err.message));
    } else if (e.key === "[" && choices.length > 1 && segment) {
      e.preventDefault();
      selectVariation(adjacentVariation(choices, segment.id, -1));
    } else if (e.key === "]" && choices.length > 1 && segment) {
      e.preventDefault();
      selectVariation(adjacentVariation(choices, segment.id, 1));
    }
  });
}

async function init() {
  $("#cancel-save").onclick = () => $("#save-mix").close();
  loadPanePrefs();
  const toggleSidebar = setupSidebar();
  setupShortcuts(toggleSidebar);
  setupMediaSession();

  let data,
    build,
    gameSync,
    setupComparison,
    channel;
  if (window.desktopMusic) {
    const { desktopCatalog } = await import("./desktop-catalog.js");
    ({
      events: cues,
      media,
      objects: nodes,
      segments: data,
      gameSync,
      channel,
      setupComparison,
      audioAvailable,
      build,
    } = await desktopCatalog());
  } else {
    const manifest = await get("catalog.json");
    build = manifest.build;
    channel = manifest.channel;
    [cues, media, nodes, data] = await Promise.all(
      [
        manifest.events,
        manifest.media,
        manifest.objects,
        manifest.segments,
      ].map(get),
    );
    // Catalogs exported before game sync support simply have no controls.
    if (manifest.gameSync) gameSync = await get(manifest.gameSync);
  }
  $("#build").textContent = [channel, build].filter(value => value != null && value !== "").join(" / ") + (audioAvailable ? "" : " · Index only");
  segments = new Map(data.map((s) => [s.id, s]));
  player = new Player(media, nodes);
  player.settings = gameSync ?? {};
  events = cues;
  // The Library starts from where the game's music starts: what its global
  // start event and the silent controllers' opening cues set.
  const start = gameSync && startEvents(events, nodes)[0];
  if (start)
    baseline = initialSync(start.id, nodes, segments, media, player.settings);
  player.sync = structuredClone(baseline);
  records = await savedMixes();
  cues = buildLibrary(cues, segments, nodes, media, gameSync?.names);
  if (setupComparison) {
    $("#added-only").onchange = browse;
    await setupComparison(older => {
      changes = older ? libraryDiff(cues, segments, media, older) : new Map();
      browse();
    });
  }
  $("#mode-live").disabled = !audioAvailable;
  const refreshLive = audioAvailable ? setupLive([channel, build].join("/")) : null;
  $("#region").add(new Option("All locations", ""));
  for (const r of [...new Set(cues.flatMap((q) => [...q.locations]))].sort())
    $("#region").add(new Option(r, r));
  $("#region").onchange = () => browse();
  $("#search").oninput = () => browse();
  browse();
  if (cues.length)
    choose(cues.find((q) => q.name.includes("Moonlight Sonata")) || cues[0]);

  let wasActive = false;
  setInterval(() => {
    try {
      if (liveMode) {
        if (live?.session?.sounding) refreshLive();
        return;
      }
      if (player.sync?.glides) {
        refreshParameterRails();
        if (segment && !busy && JSON.stringify(takes()) !== JSON.stringify(variants)) {
          const changed = applyMix(draft.custom);
          if (changed && !(player.current || busy)) refreshTakesViews();
        }
        if (Object.values(player.sync.glides).every(g => g.end <= player.ctx.currentTime) && !busy)
          delete player.sync.glides;
      }
      const before = player.current;
      player.tick();
      const v = player.current;
      if (before && !v) {
        cursor.position = 0;
        render();
        status("Playback finished");
      }
      const loop = player.loopVoice;
      const active = Boolean(v || loop || audition);
      if (!active && !wasActive) return;
      if (document.hidden) return;
      wasActive = active;
      refreshLayerLevels();
      let dt = audition ? audition.currentTime : elapsed();
      if (loop) {
        const { loopStart, loopEnd } = loop.sources[0];
        const age = player.ctx.currentTime - loop.start;
        const span = loopEnd - loopStart;
        dt =
          age < loopEnd || !(span > 0)
            ? age
            : loopStart + ((age - loopEnd) % span);
      }
      const seek = $("#seek"),
        time = $(".time");
      const totalDuration = audition
        ? (Number.isFinite(audition.duration) ? audition.duration : 0)
        : (loop?.duration ?? (segment?.durationMs || 0) / 1000);
      if (!seek?.dataset.drag) {
        if (seek) {
          if (audition && Number(seek.max) !== totalDuration)
            seek.max = totalDuration;
          seek.value = dt;
        }
        if (time)
          time.textContent = clock(dt) + " / " + clock(totalDuration);
        if (!loop && !audition) updatePlayheads(dt);
      }
      let clipped = false;
      for (const meter of document.querySelectorAll("[data-signal]")) {
        const key = meter.dataset.signal,
          main = ["left", "right"].indexOf(key);
        const level = active
          ? peak(main >= 0 ? player.stereo?.[main] : v?.meters?.get(key))
          : 0;
        const pct = Math.min(100, Math.round(Math.min(1, level) * 100));
        meter.style.height = pct + "%";
        meter.classList.toggle("hot", level >= 0.8 && level < 1);
        meter.classList.toggle("clip", level >= 1);
        if (main >= 0 && level >= 1) clipped = true;
      }
      $("#clip-light")?.classList.toggle("over", clipped);
    } catch (e) {
      status(e?.message ?? String(e));
    }
  }, 80);
}

init().catch((e) => {
  const message = e?.message ?? String(e);
  status(message);
  if (window.desktopMusic && !cues) showEmptyDesktop(message);
});
