// The app's wiring: the catalog, the Library (selection, playback, detail
// panel, track list, shortcuts, page links), Music Logic, the OS media
// controls and the 80 ms loop that keeps them moving.
import { libraryLinks } from "./library-links.js";
import { adjacentVariation } from "./variation-state.js";
import { createLibraryPlayback } from "./library-playback.js";
import { createLibrarySelection } from "./library-selection.js";
import { libraryKeyHandler } from "./library-shortcuts.js";
import { createMediaSession, mediaSessionHandlers, mediaSessionModel } from "./media-session.js";
import { prefs } from "./prefs.js";
import { createSidebar } from "./sidebar.js";
import {
  impliedFor as impliedState,
  resolveChoice,
  takesFor,
} from "./library-resolve.js";
import { libraryDiff } from "./index-snapshot.js";
import { regionFor, regionOptions, renderLibrary, selectLibraryCue, stepTrack } from "./library-view.js";
import { createDownloads, exportDialogElements } from "./downloads.js";
import { buildLibrary } from "./library.js";
import { Player } from "./engine.js";
import { fetchPiece, setPieceReader } from "./recording-source.js";
import { syncAt } from "./wwise.js";
import { initialSync, startEvents } from "./music-advisor.js";
import { createLibraryDetail } from "./library-detail.js";
import { versionsPaneState } from "./versions-pane-state.js";
import { setupMusicLogic } from "./live-setup.js";
import { gameVersionLabel, loadCatalog } from "./app-catalog.js";
import { startAppLoop } from "./app-loop.js";
import { segmented } from "./ui/choices.js";
import { $, el, status, typingTarget } from "./ui.js";

const { openDownload } = createDownloads(exportDialogElements());

// The catalog the Library and Music Logic read, filled in by init(): cues
// (the Library's entries), events, media, nodes, segments, settings (the
// game sync settings), baseline (the game state the Library starts from)
// and audioAvailable.
const catalog = {
  baseline: { groups: {}, parameters: {} },
  audioAvailable: true,
};
let player,
  logic = null, // Music Logic, where there is audio
  links = null,
  toggleSidebarFn = null,
  changes = new Map();

const isLive = () => logic?.isLive() ?? false;
const appPrefs = prefs();
const panes = versionsPaneState(appPrefs);

const playback = createLibraryPlayback({
  getPlayer: () => player,
  getSelection: () => selection,
  mix: () => detail.currentMix(),
  makeAudio: (url) => new Audio(url),
  onChange: () => detail.render(),
  onStatus: status,
});

const resolve = (id) => resolveChoice(catalog, id);
const impliedFor = (id, from) => impliedState(catalog, id, from);

function takes(
  base = selection.segment,
  settings = selection.draft,
  customTakes = settings?.custom,
) {
  return takesFor(
    catalog,
    syncAt(player.sync, player.ctx?.currentTime ?? 0),
    base,
    settings,
    customTakes,
  );
}

const selection = createLibrarySelection({
  catalog,
  getPlayer: () => player,
  resolve,
  impliedFor,
  takes,
  playback,
  makeAudio: () => new Audio(),
  onSegment: (cue, variation) => {
    links?.record(cue, variation);
    detail.clearSolos();
  },
  onSelectCue: selectLibraryCue,
  onChange: () => detail.render(),
  onStatus: status,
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
  onRendered: () => updateMediaSession(),
});

// A click or an arrow key in the track list picks a track and plays nothing;
// Enter or a double-click plays it from its start (library-shortcuts.js).
// The transport plays the picked track, so picking another stops the one
// playing. Picking the picked track again leaves it alone.
const pickTrack = (q) => {
  if (q !== selection.selected) choose(q, q.choices[0], { autoPlay: false });
};

function browse() {
  renderLibrary(catalog.cues, selection.selected, pickTrack, changes, $("#added-only").checked);
}

let mediaSession = null;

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

function showEmptyDesktop(message) {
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

function setupShortcuts(toggleSidebar) {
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
  // The game's events until the Library is built from them below.
  Object.assign(catalog, { cues: loaded.events, events: loaded.events, media, nodes });
  catalog.audioAvailable = loaded.audioAvailable;
  const gameVersion = gameVersionLabel(channel, build);
  $("#build").textContent = gameVersion + (catalog.audioAvailable ? "" : " · Index only");
  const segments = (catalog.segments = new Map(loaded.segmentList.map((s) => [s.id, s])));
  // The desktop app decodes recordings piece by piece, four at a time.
  if (window.desktopMusic) setPieceReader(fetchPiece, 4);
  player = new Player(media, nodes);
  player.settings = catalog.settings = gameSync ?? {};
  // The Library starts from where the game's music starts: what its global
  // start event and the silent controllers' opening cues set.
  const start = gameSync && startEvents(catalog.events, nodes)[0];
  if (start)
    catalog.baseline = initialSync(start.id, nodes, segments, media, player.settings);
  player.sync = structuredClone(catalog.baseline);
  const cues = (catalog.cues = buildLibrary(catalog.events, segments, nodes, media, gameSync?.names));
  if (setupComparison) {
    $("#added-only").onchange = browse;
    await setupComparison(older => {
      changes = older ? libraryDiff(cues, segments, media, older) : new Map();
      browse();
    });
  }
  if (catalog.audioAvailable)
    logic = setupMusicLogic({
      catalog,
      getPlayer: () => player,
      catalogKey: [channel, build].join("/"),
      gameVersion,
      viewSwitch,
      playback,
      selection,
      openInLibrary: (cue, segmentId, sync) => {
        choose(cue, segmentId, { autoPlay: false });
        detail.applyGameSync(sync, true);
      },
      onStatus: status,
      openDownload,
      updateMediaSession,
    });
  liveInput.disabled = !logic;
  for (const { label, value, disabled } of regionOptions(cues)) {
    const option = new Option(label, value);
    option.disabled = disabled;
    $("#region").add(option);
  }
  $("#region").onchange = () => browse();
  $("#search").oninput = () => browse();
  $("#results").ondblclick = (e) => {
    if (catalog.audioAvailable && selection.selected && e.target.closest?.("label"))
      playback.play(0).catch((err) => status(err.message));
  };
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
          if (isLive()) logic.setMode(false);
          choose(cue, variation, { recordHistory: false, autoPlay: false });
        },
        reveal() {
          $("#region").value = regionFor(selection.selected);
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

  startAppLoop({
    step: () => (isLive() ? logic.tick() : detail.tick()),
    onError: status,
  });
}

init().catch((e) => {
  const message = e?.message ?? String(e);
  status(message);
  if (window.desktopMusic && !catalog.cues) showEmptyDesktop(message);
});
