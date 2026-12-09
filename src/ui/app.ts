// The app's wiring, started by the page's entry (entry.ts, or the web
// player's browser/start.ts) on the state it built and showed the header
// with: the catalog, the Library (selection, playback, detail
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
import { TrackList } from "./library/TrackList/TrackList.tsx";
import { island } from "./app-context.ts";
import { h } from "preact";
import { createExport } from "../state/exporter.ts";
import { ExportDialog } from "./versions/ExportDialog/ExportDialog.tsx";
import { buildLibrary } from "../catalog/library.ts";
import { Player } from "../audio/engine.ts";
import { fetchPiece, setPieceReader } from "../audio/recording-source.ts";
import { syncAt } from "../audio/wwise.ts";
import { initialSync, startEvents } from "../music-logic/advisor.ts";
import { createLibraryDetail } from "./library/LibraryDetail/actions.ts";
import { LibraryDetail } from "./library/LibraryDetail/LibraryDetail.tsx";
import { FrameContext } from "./use-frame.ts";
import { LibraryVersionsPane } from "./library/VersionsPane/VersionsPane.tsx";
import { variationDescriber } from "../catalog/variation-state.ts";
import type { AppState } from "../state/app-state.ts";
import { effect, untracked } from "@preact/signals-core";
import { setupMusicLogic } from "./live/setup.ts";
import { installShortcuts } from "./shortcuts.ts";
import { MusicLogic } from "./live/MusicLogic/MusicLogic.tsx";
import { gameVersionLabel, loadCatalog } from "./shell/app-catalog.ts";
import { startPump } from "../audio/pump.ts";
import { createFrameClock } from "./frame.ts";
import { $, typingTarget } from "./primitives/ui.ts";

export function start(state: AppState) {
  // The export dialog, which the Library and Music Logic open.
  const exporter = createExport();
  const openDownload = exporter.open;
  island($("#export-root"), state, h(ExportDialog, { exporter }));

  let player: Player;
  let logic: ReturnType<typeof setupMusicLogic> | null = null;
  let links: ReturnType<typeof libraryLinks> | null = null;
  let toggleSidebarFn: ((collapsed: boolean) => void) | null = null;

  const isLive = () => logic?.isLive() ?? false;
  const { prefs: appPrefs, panes, browse } = state;
  // The catalog the Library and Music Logic read, filled in by init(): cues
  // (the Library's entries), events, media, nodes, segments, settings (the
  // game sync settings), baseline (the game state the Library starts from)
  // and audioAvailable.
  const catalog = state.catalog.data;
  const status = state.status.say;

  const playback: Playback = createPlayback({
    getPlayer: () => player,
    getSelection: () => selection,
    mix: () => selection.currentMix(),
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
  // A segment opened goes into the page's address.
  effect(() => {
    const opened = selection.segmentNews.value;
    if (opened) untracked(() => links?.record(opened.cue, opened.id));
  });
  const { choose } = selection;
  // The open cue's versions, described once per cue for the detail panel
  // and the Versions pane.
  const describer = variationDescriber();
  const describeVersions = () =>
    describer(selection.choices, { resolve, nodes: catalog.nodes, media: catalog.media });

  const detail = createLibraryDetail({
    catalog,
    getPlayer: () => player,
    selection,
    playback,
    impliedFor,
    openDownload,
    onStatus: status,
  });

  // The engine moves on whether or not the page is shown; what is drawn
  // follows on the display's frames while it is (the clock's drawers are
  // added once the catalog is loaded, and by the components). An edit the
  // stores report may move what the frames draw, so it asks for one.
  const frames = createFrameClock({ onError: status });
  effect(() => {
    void [selection.news.value, selection.mixNews.value, selection.syncNews.value, playback.news.value];
    frames.wake();
  });

  // The detail panel follows the selection, playback and panes stores.
  island($("#detail"), state, h(FrameContext.Provider, { value: frames }, h(LibraryDetail, {
    selection, playback, panes, actions: detail, catalog, getPlayer: () => player, describe: describeVersions,
    history: () => links?.controls() ?? {
      canBack: selection.history.canBack(),
      canForward: selection.history.canForward(),
      previous: selection.history.previous(),
      next: selection.history.next(),
      onBack: () => selection.navigateHistory(-1),
      onForward: () => selection.navigateHistory(1),
    },
    getLive: () => logic?.live,
    onShowTracks: () => toggleSidebarFn?.(false),
    openDownload,
    desktop: Boolean(window.desktopMusic),
  })));

  // The Versions pane follows the selection and the panes store; the
  // workspace makes room for it while it shows.
  island($("#versions-pane"), state, h(LibraryVersionsPane, {
    selection, panes, describe: describeVersions, onSelect: (id) => void detail.selectVariation(id),
  }));
  effect(() => {
    void selection.news.value;
    const open = panes.open && Boolean(untracked(() => selection.segment));
    $("#workspace")?.classList.toggle("versions-open", open);
    const pane = $("#versions-pane");
    if (pane) pane.inert = !open;
  });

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
    browse.showSelected({ focus: focused });
  }

  // The track list follows the browse store and the selection.
  function showTrackList() {
    island($("#track-list"), state, h(TrackList, {
      selected: selection.selectedCue,
      onPick: pickTrack,
      onPlay: () => {
        if (catalog.audioAvailable && selection.selected) playback.play(0).catch((err) => status(err.message));
      },
      onCollapse: () => toggleSidebarFn?.(true),
    }));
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
      divider: $("#sidebar-divider"),
      versions: $("#versions-pane"),
      prefs: appPrefs,
      ResizeObserver,
    });
    toggleSidebarFn = setCollapsed;
    return () => setCollapsed();
  }

  function setupShortcuts(toggleSidebar: () => void) {
    installShortcuts({
      isLive,
      live: () => logic?.live?.keys,
      library: libraryKeyHandler({
        isLive,
        linksActive: () => Boolean(links),
        selection,
        playback,
        panes,
        audioAvailable: () => catalog.audioAvailable,
        toggleSidebar,
        closeVersionsPane: panes.close,
        selectVariation: detail.selectVariation,
        adjacentVariation,
        stepTrack,
        typingTarget,
        onStatus: status,
      }),
    });
  }

  async function init() {
    const toggleSidebar = setupSidebar();
    setupShortcuts(toggleSidebar);
    setupMediaSession();

    const loaded = await loadCatalog({ shell: state.shell });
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
      await setupComparison((older, label) => browse.compare(older && libraryDiff(cues, segments, media, older), label));
    if (catalog.audioAvailable)
      logic = setupMusicLogic({
        catalog: { ...catalog, segments },
        hasGameState: Boolean(gameSync?.names),
        getPlayer: () => player,
        catalogKey: [channel, build].join("/"),
        gameVersion,
        shell: state.shell,
        playback,
        selection,
        openInLibrary: (cue: LibraryCue, segmentId: ChoiceId, sync: GameSync) => {
          choose(cue, segmentId, { autoPlay: false });
          selection.applyGameSync(sync);
        },
        onStatus: status,
        openDownload,
        updateMediaSession,
        frames,
        view: (container, ui) => island(container, state, h(FrameContext.Provider, { value: frames }, h(MusicLogic, ui))),
      });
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
            browse.showSelected();
          },
        });
        links.start();
      }
    }

    frames.add(() => (isLive() ? logic?.frame() : detail.moving()));
    startPump({
      step: () => {
        if (isLive() ? logic?.pump() : detail.pump()) frames.wake();
      },
      onError: status,
    });
  }

  init().catch((e) => {
    const message = e?.message ?? String(e);
    status(message);
    state.catalog.failed(message);
  });
}
