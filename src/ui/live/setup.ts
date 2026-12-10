import type { DownloadSelection } from "../../export/downloads.ts";
import type { LiveOptions } from "../../state/live.ts";
import type { PlayerCatalog, Playback, Selection } from "../../../types/library-ui.d.ts";
import type { LiveLine, LiveMoving, PointedOption, RemovalTrial } from "../../../types/live.d.ts";
import type { FrameClock } from "../frame.ts";
import type { CatalogEvent, Segment } from "../../../types/catalog.d.ts";
import type { LibraryCue } from "../../catalog/library.ts";
import type { GameSync } from "../../audio/wwise.ts";
// Music Logic in the page: the session plays through a host on a player of
// its own, so neither mode can disturb the other's voices; switching modes
// stops the one left. Built on first use (setup mounts it at once), with the
// view's actions going to the session through the controller's act().
import { Player } from "../../audio/engine.ts";
import { MusicHost } from "../../music-logic/host/host.ts";
import { MusicSession } from "../../music-logic/session/session.ts";
import { removalStatus } from "./view-model.ts";
import { moving as movingOf } from "../../music-logic/session/view.ts";
import type { LiveUI } from "./MusicLogic/context.ts";
import { createRemovals, type Removals } from "./removal.ts";
import { liveKeys } from "./keys.ts";
import type { KeyChecks } from "../shortcuts.ts";
import { createCueLookup, createLive } from "../../state/live.ts";
import { effect, untracked } from "@preact/signals-core";
import { switchPathNames } from "../../catalog/library.ts";
import { downloadBlob as saveBlob } from "../../export/downloads.ts";
import type { Shell } from "../../state/shell.ts";

interface Mounted {
  session: MusicSession; host: MusicHost; player: Player; removals: Removals; keys(event: KeyboardEvent, checks: KeyChecks): void;
  playFromLibrary(): void; transport: { playPause(): void; pause(): void; stop(): void };
}
interface SetupOptions {
  hasGameState?: boolean; catalog: Omit<PlayerCatalog, "segments"> & { segments: Map<number, Segment> };
  getPlayer(): Player | undefined; catalogKey: string; gameVersion: string; shell: Pick<Shell, "liveShown" | "switchView">;
  playback: Pick<Playback, "cue" | "rest">; selection: Pick<Selection, "segment">;
  openInLibrary(cue: LibraryCue, segmentId: number, sync: GameSync): void;
  onStatus(text: string): void; openDownload(selection: DownloadSelection): void; updateMediaSession(): void;
  downloadBlob?: typeof saveBlob; win?: Window & { scMusic?: Partial<Mounted> & { livePlayer?: Player } }; doc?: Document;
  /** The frame clock the view's moving parts are drawn on. */
  frames?: FrameClock;
  make?: {
    Player: typeof Player; MusicHost: typeof MusicHost; MusicSession: typeof MusicSession;
  };
  /** Shows the view: the app draws Music Logic with `ui`, or, given null,
   *  says it needs game state (NO_GAME_STATE). */
  view(ui: LiveUI | null): void;
  controllerOptions?: Partial<LiveOptions>;
}

export const NO_GAME_STATE =
  "Music Logic needs game state data, which this catalog does not have. Export the catalog again with the current extractor (npm run extract) or use the desktop app.";

// What each of the view's controls does to session `c`. `act` wraps an
// action (status line on error, redraw and save after); `openInLibrary(index)`
// takes a log entry's piece to the Library.
export function liveViewHandlers(c: MusicSession, { act, onStatus, openDownload, downloadBlob, refresh, openInLibrary }: {
  act: ReturnType<typeof createLive>["act"]; onStatus(text: string): void;
  openDownload(selection: DownloadSelection): void; downloadBlob: typeof saveBlob;
  refresh(): void; openInLibrary(index: number): void;
}) {
  return {
    onBegin: act(() => c.begin()),
    onPlayPause: act(() => c.playPause()),
    onStop: act(() => c.stop()),
    onReset: act(() => c.reset()),
    onSaveLog: act(() => {
      downloadBlob(new Blob([c.saveLog()], { type: "application/json" }), "Music Logic log.json");
    }),
    onLoadLog: act(async (file: File) => {
      c.loadLog(await file.text());
      onStatus(["Loaded " + file.name, c.logNote].filter(Boolean).join("; "));
    }),
    onDownload: act(() =>
      openDownload({
        name: "Music Logic log",
        // Rendered when the listener saves, from the log as it stands then.
        render: () => c.render().finally(refresh),
      }),
    ),
    onSeek: act((index: number, seconds: number) => c.seek(index, seconds)),
    onSeekLog: act((seconds: number) => c.seekLog(seconds)),
    onChoose: act((index: number, id: string, when?: string) => c.choose(index, id, when)),
    onPoint: act((option: PointedOption | null) => c.point(option)),
    onAudition: act((index: number, id: string, when?: string) => c.audition(index, id, when)),
    // Pointing at an audition gets its audio ready; nothing is redrawn.
    onConsider: (p: PointedOption | null) => c.consider(p),
    // The other way from "Play in Music Logic": the piece, in the Library,
    // with the game state it had in the log.
    onOpenInLibrary: act(openInLibrary),
    onCondition: act((group: number, value?: number | null) => c.setCondition(group, value)),
    onParameter: act((id: number, value: number | null, gesture?: object) => c.setParameter(id, value, gesture)),
    onUndo: act(() => c.undo()),
    onRedo: act(() => c.redo()),
    // Trying a removal changes nothing: nothing to redraw or save.
    onTrial: (line: LiveLine): RemovalTrial | null => c.removal(line),
    onRemove: act((line: LiveLine) => {
      const done = c.remove(line);
      if (done) onStatus(removalStatus(done));
    }),
    onCancelHeld: act((id: number) => c.cancelHeld(id)),
    onInputTiming: act((when: string) => c.setInputTiming(when)),
    onStartEvent: act((id: number) => c.setStartEvent(id)),
  };
}

// `catalog`: the app's catalog ({ cues, events, media, nodes, segments,
// audioAvailable }); `getPlayer()`: the Library's player; `catalogKey` names
// the catalog for the autosave; `shell` holds whether Music Logic is shown
// and is given the switch between it and the Library;
// `playback`/`selection`: the Library's; `openInLibrary(cue, segmentId,
// sync)` opens a piece there; `updateMediaSession()` redraws the OS
// controls. The rest is injectable for tests.
export function setupMusicLogic({
  catalog,
  hasGameState = true,
  getPlayer,
  catalogKey,
  gameVersion,
  shell,
  playback,
  selection,
  openInLibrary,
  onStatus,
  openDownload,
  updateMediaSession,
  downloadBlob = saveBlob,
  win = window,
  doc = document,
  make = { Player, MusicHost, MusicSession },
  view,
  frames,
  controllerOptions = {},
}: SetupOptions) {
  let live: Partial<Mounted> | null = null;
  // The session moves on and its structure is published: the parts of the
  // view that show what changed are drawn again.
  const refresh = () => {
    if (!live?.session || !store.shown.value) return;
    live.session.tick();
    store.sync();
    updateMediaSession();
  };
  let storage;
  try { storage = win.localStorage; } catch {}
  const store = createLive({
    storage,
    catalog: catalogKey,
    getSession: () => live?.session,
    onStatus,
    stopLibrary: () => playback.rest(),
    // Back in the Library, the selection's opening is decoded again.
    resumeLibrary: () => catalog.audioAvailable && playback.cue(),
    shown: shell.liveShown,
    ...controllerOptions,
  });
  const { act, keep, restore, setMode } = store;
  shell.switchView.value = (on: boolean) => setMode(on);
  // The page follows the store: Music Logic is built the first time it is
  // shown, and its view and the OS controls
  // are drawn again on its news.
  let shownBefore = false;
  const stopShown = effect(() => {
    const on = store.shown.value;
    if (on === shownBefore) return;
    shownBefore = on;
    if (on) untracked(mount);
  });
  let firstNews = true;
  const stopNews = effect(() => {
    void store.news.value;
    if (firstNews) firstNews = false;
    // Positions can move without the structure changing (a seek while
    // paused): the frame clock draws them.
    else untracked(() => (refresh(), updateMediaSession(), frames?.wake()));
  });
  // Saved also when the page is left.
  const onVisibility = () => { if (doc.hidden) keep(); };
  win.addEventListener("pagehide", keep);
  doc.addEventListener("visibilitychange", onVisibility);
  const libraryCue = createCueLookup(() => catalog.cues);
  function mount() {
    if (live) return;
    const player = getPlayer();
    if (!hasGameState || !player?.settings?.names) {
      live = {};
      view(null);
      return;
    }
    const { media, nodes, segments } = catalog;
    const names = new Map(catalog.cues.map((q) => [q.id, q.name])),
      paths = switchPathNames(nodes, player.settings.names);
    // The host mixes with the game's state transitions and parameter
    // defaults, read from its player's settings.
    // On the Library player's store: one place holds the decoded audio.
    // Its own owner on the shared store: never the Library's claims.
    const livePlayer = new make.Player(media, nodes, player.audio, "live");
    livePlayer.settings = player.settings;
    const onError = (e: unknown) => console.error(e);
    const host: MusicHost = new make.MusicHost({
      player: livePlayer,
      nodes,
      segments,
      media,
      // Audio that fails to load is a line in the listener's log (only ever
      // reported once the session below exists).
      onNote: (text: string) => session.note("segment", text),
      // The seed of the log in force keys each voice's Randomizer draws.
      seed: () => session.seed,
      onError,
    });
    const session: MusicSession = new make.MusicSession({
      host,
      nodes,
      segments,
      media,
      events: catalog.events.filter((event): event is CatalogEvent => !("audio" in event)),
      settings: player.settings,
      gameVersion,
      label: (id: number) => names.get(id) ?? paths(id).join(" · "),
      inLibrary: (id: number) => Boolean(libraryCue(id)),
      onError,
    });
    const c = session;
    const handlers = liveViewHandlers(c, {
      act,
      onStatus,
      openDownload,
      downloadBlob,
      refresh,
      openInLibrary: (index: number) => {
        const piece = c.libraryPiece(index),
          cue = piece && libraryCue(piece.segmentId);
        if (!cue || !piece) return;
        setMode(false);
        openInLibrary(cue, piece.segmentId, piece.sync);
      },
    });
    const removals = createRemovals({
      trial: handlers.onTrial,
      remove: handlers.onRemove,
      cancelHeld: handlers.onCancelHeld,
      logKey: () => store.structure.field("logKey").peek() ?? "",
    });
    // What moves with the clock, worked out once a frame however many parts
    // read it.
    let now: LiveMoving | null = null;
    const moving = () => {
      if (!now) {
        now = movingOf(c, (store.structure.field("parameters").peek() ?? []).map((p) => p.id));
        queueMicrotask(() => (now = null));
      }
      return now;
    };
    const playFromLibrary = act(async () => {
      const currentPlayer = getPlayer();
      if (!currentPlayer || !selection.segment || typeof selection.segment.id !== "number") return;
      const route = c.libraryStart(selection.segment.id, currentPlayer.sync);
      if (!route) return;
      const start = { ...route, sync: structuredClone(currentPlayer.sync) };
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
    live = { session, host, removals, player: livePlayer, playFromLibrary, transport, keys: liveKeys({ live: store, handlers, removals }) };
    restore(session);
    store.sync();
    const ui = { live: store, handlers, moving, removals };
    view(ui);
  }
  // Inspection handle for the desktop checks; read-only use.
  win.scMusic = {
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
      return getPlayer();
    },
  };
  function dispose() {
    stopShown();
    stopNews();
    win.removeEventListener?.("pagehide", keep);
    doc.removeEventListener?.("visibilitychange", onVisibility);
    live?.removals?.dispose();
    store.dispose();
  }
  mount();
  return {
    refresh,
    setMode,
    dispose,
    isLive: store.isLive,
    // What is mounted: {} without game state data, else { session, host,
    // removals, player, playFromLibrary, transport, keys }.
    get live() {
      return live;
    },
    // Music Logic's part of the audio pump, while it is shown and sounds:
    // the session moves on and the OS media controls follow. Answers
    // whether it sounds, so the frame clock is woken.
    pump() {
      if (!live?.session?.sounding || !store.shown.value) return false;
      live.session.tick();
      store.sync();
      updateMediaSession();
      return true;
    },
    // Its part of the frame clock: the parts that move draw themselves
    // (useFrame); this answers whether they still move.
    frame() {
      return Boolean(live?.session?.sounding && store.shown.value);
    },
  };
}
