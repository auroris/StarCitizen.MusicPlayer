// The app's wiring: the catalog, the Library (selection, playback, detail
// panel, track list, shortcuts, page links), Music Logic, the OS media
// controls, and the audio pump and frame clock that keep them moving.
import type { CatalogEvent } from "../../types/catalog.d.ts";
import type { ImpliedFor, Playback, ResolveChoice, Selection } from "../../types/library-ui.d.ts";
import type { Draft, PlayableSegment, Takes } from "../../types/player.d.ts";
import type { GameSync } from "../audio/wwise.ts";
import type { LibraryCue, ChoiceId } from "../catalog/library.ts";
import { libraryLinks } from "./library/links.ts";
import { adjacentVariation } from "../catalog/variation-state.ts";
import { createPlayback } from "../state/playback.ts";
import { createLibrary } from "../state/library.ts";
import { focusKind, libraryKeyHandler } from "./library/shortcuts.ts";
import { createMediaSession, mediaSessionHandlers, mediaSessionModel } from "./shell/media-session.ts";
import { createSidebar } from "./shell/sidebar.ts";
import {
  impliedFor as impliedState,
  resolveChoice,
  takesFor,
} from "../catalog/library-resolve.ts";
import { libraryDiff } from "../catalog/index-snapshot.ts";
import { renderLibrary, selectLibraryCue, showSelectedTrack } from "./library/view.ts";
import { createDownloads, exportDialogElements } from "../export/downloads.ts";
import { buildLibrary } from "../catalog/library.ts";
import { Player } from "../audio/engine.ts";
import { fetchPiece, setPieceReader } from "../audio/recording-source.ts";
import { syncAt } from "../audio/wwise.ts";
import { initialSync, startEvents } from "../music-logic/advisor.ts";
import { createLibraryDetail } from "./library/detail.ts";
import { createAppState } from "../state/app-state.ts";
import { effect, untracked } from "@preact/signals-core";
import { setupMusicLogic } from "./live/setup.ts";
import { gameVersionLabel, loadCatalog } from "./shell/app-catalog.ts";
import { startPump } from "../audio/pump.ts";
import { createFrameClock } from "./frame.ts";
import { segmented } from "./primitives/choices.ts";
import { $, el, status as writeStatus, typingTarget } from "./primitives/ui.ts";

const { openDownload } = createDownloads(exportDialogElements());

let player: Player;
let logic: ReturnType<typeof setupMusicLogic> | null = null;
let links: ReturnType<typeof libraryLinks> | null = null;
let toggleSidebarFn: ((collapsed: boolean) => void) | null = null;

const isLive = () => logic?.isLive() ?? false;
const state = createAppState();
const { prefs: appPrefs, panes, browse } = state;
// The catalog the Library and Music Logic read, filled in by init(): cues
// (the Library's entries), events, media, nodes, segments, settings (the
// game sync settings), baseline (the game state the Library starts from)
// and audioAvailable.
const catalog = state.catalog.data;
const status = state.status.say;
effect(() => writeStatus(state.status.said.value.text));

const playback: Playback = createPlayback({
  getPlayer: () => player,
  getSelection: () => selection,
  mix: () => detail.currentMix(),
  makeAudio: (url) => new Audio(url),
  onStatus: status,
});

const resolve: ResolveChoice = (id) => resolveChoice(catalog, id);
const impliedFor: ImpliedFor = (id, from) => impliedState(catalog, id, from);

function takes(
  base: PlayableSegment | null = selection.segment ?? null,
  settings: Draft = selection.draft,
  customTakes = settings?.custom,
): Takes {
  return takesFor(
    catalog,
    syncAt(player.sync, player.ctx?.currentTime ?? 0),
    base,
    settings,
    customTakes,
  );
}

const selection: Selection = createLibrary({
  catalog,
  getPlayer: () => player,
  resolve,
  impliedFor,
  takes,
  playback,
  makeAudio: () => new Audio(),
  onStatus: status,
});
// The track list checks the selected cue; a segment opened goes into the
// page's address.
effect(() => {
  const cue = selection.selectedCue.value;
  if (cue) untracked(() => selectLibraryCue(cue));
});
effect(() => {
  const opened = selection.segmentNews.value;
  if (opened) untracked(() => links?.record(opened.cue, opened.id));
});
const { choose } = selection;

const detail = createLibraryDetail({
  catalog,
  getPlayer: () => player,
  selection,
  playback,
  panes,
  resolve,
  impliedFor,
  takes,
  getLinks: () => links,
  getLive: () => logic?.live,
  onShowTracks: () => toggleSidebarFn?.(false),
  openDownload,
  onStatus: status,
});
detail.mount();

// A click or Up/Down selects a track: while something plays, the new track
// plays from its start; otherwise nothing starts. Enter or a double-click
// plays it from its start (library-shortcuts.ts). Picking the selected track
// again leaves it alone.
const pickTrack = (q: LibraryCue) => {
  if (q !== selection.selected) choose(q);
};

// Up and Down: the track above or below in the list as shown. A focused
// track row hands the focus on to the new one.
function stepTrack(step: number) {
  const next = browse.step(selection.selected, step);
  if (!next) return;
  const focused = focusKind(document.activeElement) === "list";
  try {
    pickTrack(next);
  } catch (err) {
    status(err instanceof Error ? err.message : String(err));
  }
  showSelectedTrack({ focus: focused });
}

// The track list and its filters follow the browse store; the filters'
// controls write to it.
function showTrackList() {
  const search = $<HTMLInputElement>("#search"), region = $<HTMLSelectElement>("#region"), addedOnly = $<HTMLInputElement>("#added-only");
  search.oninput = () => (browse.query.value = search.value);
  region.onchange = () => (browse.region.value = region.value);
  addedOnly.onchange = () => (browse.addedOnly.value = addedOnly.checked);
  effect(() => {
    if (search.value !== browse.query.value) search.value = browse.query.value;
    if (region.value !== browse.region.value) region.value = browse.region.value;
    if (addedOnly.checked !== browse.addedOnly.value) addedOnly.checked = browse.addedOnly.value;
  });
  effect(() => renderLibrary(browse.visibleCues.value, untracked(() => selection.selected ?? null), pickTrack, browse.changes.value));
}

let mediaSession: ReturnType<typeof createMediaSession> | null = null;

function updateMediaSession() {
  if (!mediaSession) return;
  const live = isLive();
  mediaSession.update(
    mediaSessionModel({
      liveMode: live,
      snapshot: live && logic?.live?.session ? logic.live.session.snapshot() : null,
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
  // The OS controls follow what the panel shows.
  effect(() => {
    void [selection.news.value, playback.news.value];
    untracked(updateMediaSession);
  });
  mediaSession = createMediaSession({
    mediaSession: navigator.mediaSession,
    MediaMetadata: typeof MediaMetadata !== "undefined" ? MediaMetadata : null,
    handlers: mediaSessionHandlers({
      isLive,
      getLive: () => logic?.live,
      audioAvailable: () => catalog.audioAvailable,
      selection,
      playback,
      selectVariation: detail.selectVariation,
      adjacentVariation,
      onStatus: status,
    }),
  });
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

function showEmptyDesktop(message: string) {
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

function setupShortcuts(toggleSidebar: () => void) {
  window.addEventListener("keydown", libraryKeyHandler({
    isLive,
    linksActive: () => Boolean(links),
    selection,
    playback,
    panes,
    audioAvailable: () => catalog.audioAvailable,
    toggleSidebar,
    closeVersionsPane: detail.closeVersionsPane,
    selectVariation: detail.selectVariation,
    adjacentVariation,
    stepTrack,
    typingTarget,
    onStatus: status,
  }));
}

async function init() {
  const viewSwitch = segmented("View", [
    ["library", "Library", "Browse the music library"],
    ["live", "Music Logic", "Play the music as the game would"],
  ], value => logic?.setMode(value === "live"));
  viewSwitch.classList.add("mode-switch");
  const [libraryInput, liveInput] = viewSwitch.querySelectorAll("input");
  libraryInput.id = "mode-library";
  liveInput.id = "mode-live";
  liveInput.disabled = true;
  viewSwitch.set("library");
  $("#view-switch").replaceWith(viewSwitch);

  const toggleSidebar = setupSidebar();
  setupShortcuts(toggleSidebar);
  setupMediaSession();

  const loaded = await loadCatalog();
  const { media, nodes, gameSync, channel, build, setupComparison } = loaded;
  Object.assign(catalog, { events: loaded.events, media, nodes });
  catalog.audioAvailable = loaded.audioAvailable;
  const gameVersion = gameVersionLabel(channel, build);
  const segments = new Map(loaded.segmentList.map(s => [s.id, s]));
  catalog.segments = new Map(segments);
  // The desktop app decodes recordings piece by piece, four at a time.
  if (window.desktopMusic) setPieceReader(fetchPiece, 4);
  player = new Player(media, nodes);
  player.onEnded = playback.ended;
  player.settings = catalog.settings = gameSync ?? catalog.settings;
  // The Library starts from where the game's music starts: what its global
  // start event and the silent controllers' opening cues set.
  const start = gameSync && startEvents(catalog.events.filter((event): event is CatalogEvent => !("audio" in event)), nodes)[0];
  if (start)
    catalog.baseline = initialSync(start.id, nodes, segments, media, player.settings);
  player.sync = structuredClone(catalog.baseline);
  const cues = (catalog.cues = buildLibrary(catalog.events, segments, nodes, media, gameSync?.names));
  state.catalog.loaded({ version: gameVersion });
  if (setupComparison)
    await setupComparison(older => {
      browse.changes.value = older ? libraryDiff(cues, segments, media, older) : new Map();
    });
  if (catalog.audioAvailable)
    logic = setupMusicLogic({
      catalog: { ...catalog, segments },
      hasGameState: Boolean(gameSync?.names),
      getPlayer: () => player,
      catalogKey: [channel, build].join("/"),
      gameVersion,
      viewSwitch,
      playback,
      selection,
      openInLibrary: (cue: LibraryCue, segmentId: ChoiceId, sync: GameSync) => {
        choose(cue, segmentId, { autoPlay: false });
        detail.applyGameSync(sync, true);
      },
      onStatus: status,
      openDownload,
      updateMediaSession,
    });
  liveInput.disabled = !logic;
  $("#results").ondblclick = (e) => {
    if (catalog.audioAvailable && selection.selected && e.target instanceof Element && e.target.closest("label"))
      playback.play(0).catch((err) => status(err.message));
  };
  showTrackList();
  if (cues.length) {
    const defaultCue = cues.find(q => q.name.includes("Moonlight Sonata")) || cues[0];
    if (window.desktopMusic) choose(defaultCue);
    else {
      links = libraryLinks({
        cues, defaultCue, status,
        routes: document.documentElement.hasAttribute("data-static-build")
          ? (await import("/song-routes.js")).default : [],
        select(cue, variation) {
          if (isLive()) logic?.setMode(false);
          choose(cue, variation, { recordHistory: false, autoPlay: false });
        },
        reveal() {
          browse.reveal(selection.selected);
          toggleSidebarFn?.(false);
          showSelectedTrack();
        },
      });
      links.start();
    }
  }

  // The engine moves on whether or not the page is shown; what is drawn
  // follows on the display's frames while it is.
  const frames = createFrameClock({ onError: status });
  frames.add(() => (isLive() ? logic?.frame() : detail.frame()));
  startPump({
    step: () => {
      if (isLive() ? logic?.pump() : detail.pump()) frames.wake();
    },
    onError: status,
  });
}

// What is shown of the catalog: the game version in the header, the
// location list, and the desktop app's empty state when none could load.
effect(() => {
  const version = state.catalog.gameVersion.value;
  if (version) $("#build").textContent = version + (state.catalog.audioAvailable.value ? "" : " · Index only");
});
effect(() => {
  const region = $<HTMLSelectElement>("#region");
  for (const { label, value, disabled } of state.catalog.regionOptions.value) {
    if ([...region.options].some((option) => option.value === value)) continue;
    const option = new Option(label, value);
    option.disabled = disabled;
    region.add(option);
  }
});
effect(() => {
  if (state.catalog.status.value === "error" && window.desktopMusic) untracked(() => showEmptyDesktop(state.catalog.error.value));
});

init().catch((e) => {
  const message = e?.message ?? String(e);
  status(message);
  state.catalog.failed(message);
});
