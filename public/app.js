import { libraryLinks } from "./library-links.js";
import {
  renderVariationPanel,
  renderVersionsPane,
  renderMixBar,
  renderRepairBanner,
  openSaveVariation,
} from "./variation-view.js";
import { adjacentVariation } from "./variation-state.js";
import { createLibraryPlayback } from "./library-playback.js";
import { createLibrarySelection } from "./library-selection.js";
import { createMixPresets } from "./mix-presets.js";
import { libraryKeyAction } from "./library-shortcuts.js";
import { createMediaSession, mediaSessionModel } from "./media-session.js";
import { prefs } from "./prefs.js";
import { createSidebar } from "./sidebar.js";
import { captureViewState } from "./view-state.js";
import {
  impliedFor as impliedState,
  resolveChoice,
  takesFor,
} from "./library-resolve.js";
import { mixerStrip } from "./mixer-view.js";
import { transportView } from "./transport-view.js";
import { libraryDiff } from "./index-snapshot.js";
import { renderLibrary, selectLibraryCue } from "./library-view.js";
import { renderTimeline } from "./parts-view.js";
import {
  availableTakes,
  mixSettings,
  setMixMode,
  setLevel,
  toggleMute,
  toggleSolo,
  setTake,
  reassignLayer,
  resetDraft,
} from "./mix-state.js";
import { savedMixes, storeMix, deleteMix } from "./variations.js";
import { createDownloads, downloadBlob, exportDialogElements } from "./downloads.js";
import { buildLibrary, switchPathNames } from "./library.js";
import { Player, authoredDb, peak } from "./engine.js";
import { fetchPiece, setPieceReader } from "./recording-source.js";
import { hostSync } from "./music-session-sync.js";
import { parameterValue, syncAt, withParameterGlides } from "./wwise.js";
import { gameSyncView } from "./game-sync-view.js";
import { initialSync, startEvents } from "./music-advisor.js";
import { MusicHost } from "./music-host.js";
import { MusicSession } from "./music-session.js";
import { createLiveView } from "./live-view.js";
import { createCueLookup, createLiveController } from "./live-controller.js";
import { $, el, status, typingTarget } from "./ui.js";

const { openDownload } = createDownloads(exportDialogElements());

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
  solos = new Set(),
  timelineOpen = true,
  paneOpen = false,
  paneTab = "cue",
  events = [],
  baseline = { groups: {}, parameters: {} },
  audioAvailable = true,
  changes = new Map(),
  liveMode = false,
  live = null;

// Live view of the catalog bindings init() sets.
const catalogView = {
  get cues() {
    return cues;
  },
  get media() {
    return media;
  },
  get nodes() {
    return nodes;
  },
  get segments() {
    return segments;
  },
  get settings() {
    return player.settings;
  },
  get baseline() {
    return baseline;
  },
  get audioAvailable() {
    return audioAvailable;
  },
};

let links, toggleSidebarFn = null;
const PANE_OPEN_KEY = "sc-music-versions-open";
const PANE_TAB_KEY = "sc-music-versions-tab";

const appPrefs = prefs();

function loadPanePrefs() {
  paneOpen = appPrefs.get(PANE_OPEN_KEY) === "1";
  const savedTab = appPrefs.get(PANE_TAB_KEY);
  if (savedTab === "cue" || savedTab === "shared") paneTab = savedTab;
}

function savePanePrefs() {
  appPrefs.set(PANE_OPEN_KEY, paneOpen ? "1" : "0");
  appPrefs.set(PANE_TAB_KEY, paneTab);
}

function applyVersionsPaneState() {
  const open = paneOpen && Boolean(selection.segment);
  $("#workspace")?.classList.toggle("versions-open", open);
  const pane = $("#versions-pane");
  if (pane) pane.inert = !open;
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

const playback = createLibraryPlayback({
  getPlayer: () => player,
  getSelection: () => selection,
  mix: currentMix,
  makeAudio: (url) => new Audio(url),
  onChange: render,
  onStatus: status,
});

const resolve = (id) => resolveChoice(catalogView, id);
const impliedFor = (id, from) => impliedState(catalogView, id, from);

function takes(
  base = selection.segment,
  settings = selection.draft,
  customTakes = settings?.custom,
) {
  return takesFor(
    catalogView,
    syncAt(player.sync, player.ctx?.currentTime ?? 0),
    base,
    settings,
    customTakes,
  );
}

const selection = createLibrarySelection({
  catalog: catalogView,
  getPlayer: () => player,
  resolve,
  impliedFor,
  takes,
  playback,
  makeAudio: () => new Audio(),
  // A new segment drops the solos and the loaded mix.
  onSegment: (cue, variation) => {
    links?.record(cue, variation);
    solos.clear();
    presets.clearLoaded();
  },
  onSelectCue: selectLibraryCue,
  onChange: render,
  onStatus: status,
});
const { choose, setSegment } = selection;

const presets = createMixPresets({
  store: { savedMixes, storeMix, deleteMix },
  getCues: () => cues,
  isSwitchCue: id => nodes[id]?.type === "CAkMusicSwitchCntr",
  getSelection: () => selection,
  choose,
  setSegment,
  retake: () => {
    solos.clear();
    selection.setVariants(takes());
  },
  playback,
  openSave: openSaveVariation,
  onBrowse: browse,
  onChange: render,
  onStatus: status,
});

function browse() {
  renderLibrary(cues, selection.selected, choose, presets.records, changes, $("#added-only").checked);
}

// The listener moved a state or game parameter. Playing layers follow it on
// their own; a switch track that lands on another take needs a restart (or a
// desk/timeline refresh while paused so the new take is shown right away).
function applyGameSync(next, redraw = false) {
  if (player.current)
    next = withParameterGlides(player.sync, next, player.settings, player.ctx.currentTime);
  player.gameSync(next);
  refreshParameterRails();
  const takesChanged = applyMix(selection.draft.custom);
  if (redraw) render();
  else {
    if (takesChanged && !playback.playing()) refreshTakesViews();
    refreshLayerLevels();
  }
}

function currentMix() {
  return mixSettings(selection.draft, selection.draft.custom, solos);
}

function applyMix(mode = true, edit) {
  setMixMode(selection.draft, mode, () => player.originalLevels(selection.segment));
  edit?.();
  const next = takes(),
    changed = JSON.stringify(next) !== JSON.stringify(selection.variants);
  selection.setVariants(next);
  return playback.applyMix(changed);
}

const parameterDisplays = new Map();
function refreshParameterRails() {
  const actual = syncAt(player.sync, player.ctx?.currentTime ?? 0);
  for (const [id, display] of parameterDisplays)
    display(parameterValue(id, player.sync, player.settings), parameterValue(id, actual, player.settings));
}
const meterDisplays = [];
const layerDisplays = new Map();
function refreshLayerLevels() {
  if (!layerDisplays.size) return;
  const mix = currentMix(), position = playback.elapsed();
  for (const [track, display] of layerDisplays) {
    const id = track.id;
    display(
      player.layerDb(selection.segment, track, selection.variants[id], position, mix),
      selection.draft.custom,
      selection.draft.levels[id] ?? authoredDb(id, nodes),
    );
  }
}

function strip(label, track, id) {
  const master = id === null;
  const base = master ? 0 : authoredDb(id, nodes);
  const level = selection.draft.custom
    ? master
      ? selection.draft.master
      : (selection.draft.levels[id] ?? base)
    : base;
  const layerTakes = master ? [] : availableTakes(track, media);
  return mixerStrip(label, id, {
    base,
    level,
    registerMeters: display => meterDisplays.push(display),
    registerLevel: (display) => layerDisplays.set(track, display),
    custom: selection.draft.custom,
    muted: selection.draft.mutes.includes(id),
    solo: solos.has(id),
    takes: layerTakes,
    activeTake: master ? undefined : (selection.variants[id] ?? layerTakes[0]),
    onTake: master
      ? null
      : (takeId) => {
          setTake(selection.draft, id, takeId);
          applyMix();
          render();
        },
    onLevel: (v) => {
      applyMix(true, () => setLevel(selection.draft, id, v));
      syncMode();
      refreshLayerLevels();
    },
    onReset: () => {
      if (!selection.draft.custom) return;
      setLevel(selection.draft, id, undefined);
      applyMix();
      syncMode();
      refreshLayerLevels();
    },
    onLevelCommit: selection.draft.custom ? refreshMixBar : render,
    onMute: () => {
      toggleMute(selection.draft, id);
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
  if (gameNote) gameNote.hidden = selection.draft.custom;
  // The Version Manager's open button also carries data-mode.
  for (const b of document.querySelectorAll(".seg-btn[data-mode]")) {
    const on = (b.dataset.mode === "custom") === selection.draft.custom;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  }
}

function downloadSelection() {
  const part = selection.segment?.id.startsWith("part:")
    ? media[selection.segment.id.slice(5)]
    : null;
  const rawPath = selection.draft.custom ? null : selection.selected.audio || part?.audio;
  if (!rawPath && !selection.segment) return status("Select a variation with audio to download.");
  const exportTime = player.ctx?.currentTime ?? 0;
  openDownload({
    name:
      presets.records.find((r) => r.id === presets.loadedId)?.name ||
      selection.selected.name +
        (selection.choices.length > 1
          ? " - Variation " + (selection.choices.indexOf(selection.segment?.id) + 1)
          : ""),
    path: rawPath,
    channels: rawPath ? part?.channels : undefined,
    segment: selection.segment,
    media,
    nodes,
    variants: { ...selection.variants },
    mix: structuredClone(currentMix()),
    settings: player.settings,
    sync: structuredClone(hostSync(player.sync, -exportTime)),
    audio: player.audio,
  });
}

function seekTo(seconds) {
  const auditioning = playback.auditioning();
  playback.seek(seconds);
  if (auditioning) return;
  libraryTransport?.update(seconds, (selection.segment?.durationMs || 0) / 1000);
  updatePlayheads(seconds);
  refreshLayerLevels();
}

function updatePlayheads(seconds) {
  const dur = (selection.segment?.durationMs || 0) / 1000;
  const pct = dur > 0 ? Math.min(100, Math.max(0, (seconds / dur) * 100)) : 0;
  for (const ph of document.querySelectorAll(".playhead")) {
    ph.style.left = pct + "%";
  }
}

function buildMixBar() {
  return renderMixBar({
    selected: selection.selected,
    segment: selection.segment,
    choices: selection.choices,
    draft: selection.draft,
    records: presets.records,
    cues,
    loadedId: presets.loadedId,
    unlinkedOpen: selection.unlinkedOpen,
    onToggleUnlinked: (open) => {
      selection.setUnlinkedOpen(open);
      render();
    },
    onMode: (mode) => {
      applyMix(mode);
      render();
    },
    onReset: () => {
      resetDraft(selection.draft);
      presets.clearLoaded();
      presets.clearRepair();
      solos.clear();
      applyMix(false);
      render();
      status("Restored Original mix");
    },
    onSaveNew: presets.saveMixAsNew,
    onUpdateLoaded: presets.updateLoadedMix,
    onLoadRecord: presets.loadRecord,
    onRenameRecord: presets.renameLoadedMix,
    onDeleteRecord: presets.deleteSavedMix,
  });
}

function buildDesk() {
  meterDisplays.length = 0;
  layerDisplays.clear();
  const desk = el("div", "", "mix-desk");
  selection.segment.tracks.forEach((t, i) => desk.append(strip("L" + (i + 1), t, t.id)));
  desk.append(strip("Master", null, null));
  return desk;
}

function buildTimeline() {
  return renderTimeline({
    audioAvailable,
    segment: selection.segment,
    media,
    variants: selection.variants,
    name: selection.selected.name,
    position: playback.elapsed(),
    open: timelineOpen,
    onToggleOpen: (open) => {
      timelineOpen = open;
      render();
    },
    onSeek: seekTo,
    listen: playback.listen,
    openDownload,
    loop: playback.loop,
  });
}

function refreshTakesViews() {
  if (!selection.selected || !selection.segment) return;
  const currentDesk = $("#detail .mix-desk");
  // Only the desk is rebuilt: keep its scroll, nothing else.
  const view = captureViewState({ panel: $("#detail") });
  if (currentDesk) {
    currentDesk.replaceWith(buildDesk());
    view.restore();
  }
  const currentTimeline = $("#detail .timeline-section");
  if (currentTimeline) currentTimeline.replaceWith(buildTimeline());
}

function refreshMixBar() {
  if (!selection.selected || !selection.segment) return;
  const current = $("#detail .mix-section");
  if (current) current.replaceWith(buildMixBar());
  else render();
}

let libraryTransport;

function render() {
  parameterDisplays.clear();
  meterDisplays.length = 0;
  layerDisplays.clear();
  const panel = $("#detail");
  const deskEl = $("#desk");
  const versionsPane = $("#versions-pane");
  const view = captureViewState({
    panel,
    desk: deskEl,
    versionsPane,
    activeElement: document.activeElement,
  });

  if (!selection.selected) {
    libraryTransport = null;
    panel.replaceChildren();
    versionsPane?.replaceChildren();
    applyVersionsPaneState();
    return;
  }

  const shared = selection.segment ? selection.getSharedCues() : [];
  const historyProps = links?.controls() ?? {
    canBack: selection.history.canBack(),
    canForward: selection.history.canForward(),
    previous: selection.history.previous(),
    next: selection.history.next(),
    onBack: () => selection.navigateHistory(-1),
    onForward: () => selection.navigateHistory(1),
  };

  const frag = document.createDocumentFragment();
  libraryTransport = transportView(selection.selected, selection.segment, {
    audioAvailable,
    position: playback.position(),
    duration: playback.duration(),
    running: playback.running(),
    auditioning: playback.auditioning(),
    onShowTracks: () => toggleSidebarFn?.(false),
    onToggle: () => playback.toggle(),
    looping: playback.looping(),
    onStop: playback.stop,
    onSeek: seekTo,
    onDownload: downloadSelection,
  });
  frag.append(libraryTransport.root);

  const varPanel = renderVariationPanel({
    choices: selection.choices,
    segment: selection.segment,
    cueId: selection.selected.id,
    resolve,
    nodes,
    media,
    records: presets.records,
    drafts: selection.drafts,
    paneOpen,
    paneTab,
    sharedCount: shared.length,
    history: historyProps,
    onOpenPane: openVersionsPane,
    onSelect: selectVariation,
  });
  if (selection.segment) {
    frag.append(buildMixBar());
    if (varPanel) frag.append(varPanel);

    const repairBanner = renderRepairBanner({
      segment: selection.segment,
      draft: selection.draft,
      media,
      repair: presets.repair,
      onRebase: presets.rebase,
      onReassign(id, dest) {
        reassignLayer(selection.draft, id, dest);
        applyMix();
        render();
        status("Reassigned layer — update or save mix to keep.");
      },
      onTake(track, id) {
        setTake(selection.draft, track, id);
        applyMix();
        render();
        status("Cleared missing take — update or save mix to keep.");
      },
    });
    if (repairBanner) frag.append(repairBanner);

    const gameState = gameSyncView(selection.segment, {
      custom: selection.draft.custom,
      nodes,
      settings: player.settings,
      sync: player.sync,
      baseline: impliedFor(selection.segment.id, baseline) ?? baseline,
      onChange: applyGameSync,
      registerParameter: (id, display) => parameterDisplays.set(id, display),
      onPlayInMusicLogic: live?.playFromLibrary ?? null,
      canPlayInMusicLogic: (sync) =>
        Boolean(live?.session?.libraryStart(selection.segment.id, sync)),
    });
    if (gameState) frag.append(gameState);
    refreshParameterRails();

    frag.append(buildDesk(), buildTimeline());
  }

  panel.replaceChildren(frag);
  applyVersionsPaneState();
  if (versionsPane) {
    if (paneOpen && selection.segment) {
      renderVersionsPane(versionsPane, {
        choices: selection.choices,
        segment: selection.segment,
        cueId: selection.selected.id,
        resolve,
        nodes,
        media,
        records: presets.records,
        drafts: selection.drafts,
        tab: paneTab,
        shared,
        sharedQuery: selection.sharedQuery,
        expandedShared: selection.expandedShared,
        filter: selection.varFilter,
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
          selection.setSharedQuery(q);
        },
      });
    } else {
      versionsPane.replaceChildren();
    }
  }
  refreshLayerLevels();
  view.restore();
  updateMediaSession();
}

let mediaSession = null;

function updateMediaSession() {
  if (!mediaSession) return;
  mediaSession.update(
    mediaSessionModel({
      liveMode,
      snapshot: liveMode && live?.session ? live.session.snapshot() : null,
      selected: selection.selected,
      segment: selection.segment,
      choices: selection.choices,
      running: playback.running(),
      storedPosition: playback.storedPosition(),
    }),
  );
}

function setupMediaSession() {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  mediaSession = createMediaSession({
    mediaSession: navigator.mediaSession,
    MediaMetadata: typeof MediaMetadata !== "undefined" ? MediaMetadata : null,
    handlers: {
      play: () => {
        if (!audioAvailable) return;
        if (liveMode) {
          if (live?.session?.phase !== "playing") live?.transport?.playPause();
        } else if (selection.selected && !playback.running()) {
          playback.play().catch((e) => status(e.message));
        }
      },
      pause: () => {
        if (liveMode) {
          live?.transport?.pause();
        } else if (playback.looping() || playback.auditioning()) {
          playback.stop();
        } else if (playback.playing()) {
          playback.pause();
        }
      },
      stop: () => {
        if (liveMode) live?.transport?.stop();
        else playback.stop();
      },
      previoustrack: () => {
        if (!liveMode && selection.choices.length > 1 && selection.segment)
          selectVariation(adjacentVariation(selection.choices, selection.segment.id, -1));
      },
      nexttrack: () => {
        if (!liveMode && selection.choices.length > 1 && selection.segment)
          selectVariation(adjacentVariation(selection.choices, selection.segment.id, 1));
      },
    },
  });
}

async function changeVariation(id) {
  if (!id || !selection.segment || selection.segment.id === id) return;
  if (playback.playing()) {
    setSegment(id, { renderNow: false });
    await playback.play(0);
  } else {
    playback.stop();
    setSegment(id);
    status("");
  }
}

// Entry point for every UI caller: plain click and key handlers have no catch.
function selectVariation(id) {
  return changeVariation(id).catch((err) => status(err.message));
}

function setupSidebar() {
  const { setCollapsed } = createSidebar({
    workspace: $("#workspace"),
    sidebar: $("#sidebar"),
    collapseBtn: $("#sidebar-collapse"),
    divider: $("#sidebar-divider"),
    versions: $("#versions-pane"),
    prefs: appPrefs,
    ResizeObserver,
  });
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
  let storage;
  try { storage = window.localStorage; } catch {}
  const { act, keep, restore, setMode } = createLiveController({
    storage,
    catalog,
    getSession: () => live?.session,
    refresh,
    onStatus: status,
    isLive: () => liveMode,
    setLive: (on) => {
      liveMode = on;
    },
    showMode: (on) => {
      $("#mode-library").setAttribute("aria-pressed", String(!on));
      $("#mode-live").setAttribute("aria-pressed", String(on));
      $("#workspace").hidden = on;
      $("#live").hidden = !on;
      // Back in the Library, the selection's opening is decoded again.
      if (!on && audioAvailable) playback.cue();
    },
    stopLibrary: () => playback.rest(),
    mount,
    updateMediaSession,
  });
  // Saved also when the page is left.
  window.addEventListener("pagehide", keep);
  document.addEventListener("visibilitychange", () => document.hidden && keep());
  const libraryCue = createCueLookup(() => cues);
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
    // On the Library player's store: one place holds the decoded audio.
    const livePlayer = new Player(media, nodes, player.audio);
    livePlayer.settings = player.settings;
    const onError = (e) => console.error(e);
    const host = new MusicHost({
      player: livePlayer,
      nodes,
      segments,
      media,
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
        downloadBlob(new Blob([c.saveLog()], { type: "application/json" }), "Music Logic log.json");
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
      // Pointing at an audition gets its audio ready; nothing is redrawn.
      onConsider: (p) => c.consider(p),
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
      const route = c.libraryStart(selection.segment.id, player.sync);
      if (!route) return;
      const start = { ...route, sync: structuredClone(player.sync) };
      setMode(true, { fresh: true });
      await c.begin(start);
    });
    // OS media keys go through act() too: pause/stop end `sounding` at once, so
    // the 80 ms loop would never redraw the view or the OS controls.
    const transport = {
      playPause: act(() => c.playPause()),
      pause: act(() => c.pause()),
      stop: act(() => c.stop()),
    };
    live = { session, host, view, player: livePlayer, playFromLibrary, transport };
    $("#live").replaceChildren(view.element);
    restore(session);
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
    if (liveMode) return;
    if (links && e.altKey && ["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const active = document.activeElement;
    const action = libraryKeyAction(e, {
      liveMode,
      dialogOpen: Boolean(document.querySelector("dialog[open]")),
      typing: typingTarget(active),
      activeTag: active?.tagName,
      paneOpen,
      canBack: selection.history.canBack(),
      canForward: selection.history.canForward(),
      selected: Boolean(selection.selected),
      audioAvailable,
      hasVariations: selection.choices.length > 1 && Boolean(selection.segment),
      looping: playback.looping(),
      auditioning: playback.auditioning(),
      playing: playback.playing(),
    });
    if (!action) return;
    e.preventDefault();
    if (action.type === "sidebar") toggleSidebar();
    else if (action.type === "history") selection.navigateHistory(action.step);
    else if (action.type === "closePane") closeVersionsPane();
    else if (action.type === "stop") playback.stop();
    else if (action.type === "pause") playback.pause();
    else if (action.type === "play") playback.play().catch((err) => status(err.message));
    else if (action.type === "variation")
      selectVariation(adjacentVariation(selection.choices, selection.segment.id, action.step));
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
  if (window.desktopMusic || window.browserMusic) {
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
    } = window.browserMusic ?? await (await import("./desktop-catalog.js")).desktopCatalog());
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
    // A catalog of .wem files is decoded here, from byte ranges of them.
    if (manifest.recordings === "wem") (await import("./wem-source.js")).useWemRecordings(media);
    // Catalogs exported before game sync support simply have no controls.
    if (manifest.gameSync) gameSync = await get(manifest.gameSync);
  }
  $("#build").textContent = [channel, build].filter(value => value != null && value !== "").join(" / ") + (audioAvailable ? "" : " · Index only");
  segments = new Map(data.map((s) => [s.id, s]));
  // The desktop app decodes recordings piece by piece, four at a time.
  if (window.desktopMusic) setPieceReader(fetchPiece, 4);
  player = new Player(media, nodes);
  player.settings = gameSync ?? {};
  events = cues;
  // The Library starts from where the game's music starts: what its global
  // start event and the silent controllers' opening cues set.
  const start = gameSync && startEvents(events, nodes)[0];
  if (start)
    baseline = initialSync(start.id, nodes, segments, media, player.settings);
  player.sync = structuredClone(baseline);
  cues = buildLibrary(cues, segments, nodes, media, gameSync?.names);
  await presets.loadRecords();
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
  const locations = new Set(cues.flatMap(q => [...q.locations]));
  for (const r of [...locations].sort())
    $("#region").add(new Option(r, r));
  $("#region").onchange = () => browse();
  $("#search").oninput = () => browse();
  browse();
  if (cues.length) {
    const defaultCue = cues.find(q => q.name.includes("Moonlight Sonata")) || cues[0];
    if (window.desktopMusic) choose(defaultCue);
    else {
      links = libraryLinks({
        cues, defaultCue, status,
        routes: document.documentElement.hasAttribute("data-static-build")
          ? (await import("/song-routes.js")).default : [],
        select(cue, variation) {
          if (liveMode) $("#mode-library").click();
          choose(cue, variation, { recordHistory: false, autoPlay: false });
        },
        reveal() {
          $("#region").value = "";
          $("#search").value = "";
          $("#added-only").checked = false;
          toggleSidebarFn(false);
          browse();
          $("#results input:checked")?.closest("label")?.scrollIntoView({ block: "nearest" });
        },
      });
      links.start();
    }
  }

  let wasActive = false;
  setInterval(() => {
    try {
      if (liveMode) {
        if (live?.session?.sounding) refreshLive();
        return;
      }
      const gliding = Boolean(player.sync?.glides);
      if (gliding) {
        refreshParameterRails();
        if (selection.segment && !playback.busy() && JSON.stringify(takes()) !== JSON.stringify(selection.variants)) {
          const changed = applyMix(selection.draft.custom);
          if (changed && !playback.playing()) refreshTakesViews();
        }
        playback.settleGlides();
      }
      const { voice: v, loop, active } = playback.tick();
      if (!active && !wasActive) {
        // Paused or stopped, a glide still moves the levels the faders show.
        if (gliding && !document.hidden) refreshLayerLevels();
        return;
      }
      if (document.hidden) return;
      wasActive = active;
      refreshLayerLevels();
      const dt = playback.playhead();
      const totalDuration = playback.duration();
      if (libraryTransport?.update(dt, totalDuration) && !loop && !playback.auditioning())
        updatePlayheads(dt);
      const readPeak = key => {
        if (!active) return 0;
        if (key === "left") return peak(player.stereo?.[0]);
        if (key === "right") return peak(player.stereo?.[1]);
        return peak(v?.meters?.get(key));
      };
      for (const display of meterDisplays) display(readPeak);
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
