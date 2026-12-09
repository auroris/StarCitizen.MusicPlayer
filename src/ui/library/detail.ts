// The Library's detail panel and its orchestration: what render() builds for
// the selection (transport, version bar, game state, mixer desk, timeline,
// Versions pane), the partial refreshes that keep it current without a full
// rebuild, the game-sync and mix edits made from it, and the Library's parts
// of the audio pump and the frame clock.
//
// `catalog` is the app's catalog object ({ media, nodes, baseline,
// audioAvailable }, read at call time); `getPlayer()` the Library's player;
// `selection` and `playback` the Library's selection and playback; `panes`
// the Versions pane state; `resolve`, `impliedFor` and `takes` the Library's
// lookups bound to the catalog; `getLinks()` and `getLive()` the page links
// and Music Logic, once there; `onShowTracks()` shows the track list;
// `openDownload(options)` opens the export dialog; `onStatus(text)` is the
// status line. mount() keeps the panel drawn from the stores' signals.
import type { Panes, ResolveChoice, ImpliedFor, PlayerCatalog, Playback, Selection } from "../../../types/library-ui.d.ts";
import type { Takes } from "../../../types/player.d.ts";
import type { SegmentTrack } from "../../../types/catalog.d.ts";
import type { ChoiceId } from "../../catalog/library.ts";
import type { GameSync } from "../../audio/wwise.ts";
import type { MeterKey, LevelDisplay, MeterDisplay } from "./mixer-view.ts";
import type { Player } from "../../audio/engine.ts";
import type { libraryLinks } from "./links.ts";
import { renderVariationPanel, renderVersionsPane } from "./variation-view.ts";
import { variationDescriber } from "../../catalog/variation-state.ts";
import { captureViewState } from "./view-state.ts";
import { mixerStrip } from "./mixer-view.ts";
import { transportView } from "./transport-view.ts";
import { renderTimeline } from "./parts-view.ts";
import {
  availableTakes,
  mixSettings,
  setLevel,
  toggleMute,
  toggleSolo,
  setTake,
  resetDraft,
} from "../../catalog/mix-state.ts";
import { authoredDb, peak } from "../../audio/engine.ts";
import { parameterValue, syncAt, withParameterGlides } from "../../audio/wwise.ts";
import { gameSyncView } from "./game-sync-view.ts";
import { selectionDownload } from "../../export/library-download.ts";
import { $, el } from "../primitives/ui.ts";
import { effect, untracked } from "@preact/signals-core";

export function createLibraryDetail({
  catalog,
  getPlayer,
  selection,
  playback,
  panes,
  resolve,
  impliedFor,
  takes,
  getLinks = () => null,
  getLive = () => null,
  onShowTracks = () => {},
  openDownload,
  onStatus,
}: {
  catalog: PlayerCatalog; getPlayer: () => Player; selection: Selection; playback: Playback; panes: Panes;
  resolve: ResolveChoice; impliedFor: ImpliedFor; takes: () => Takes;
  getLinks?: () => ReturnType<typeof libraryLinks> | null;
  getLive?: () => { playFromLibrary?: () => void; session?: { libraryStart: (id: number, sync: GameSync) => unknown } } | null | undefined;
  onShowTracks?: () => void; openDownload: (options: NonNullable<ReturnType<typeof selectionDownload>> | { name: string; path: string; channels?: number }) => void;
  onStatus: (text: string) => void;
}) {
  const solos = selection.solos;
  let libraryTransport: ReturnType<typeof transportView> | null = null,
    gameStateView: ReturnType<typeof gameSyncView> | null = null,
    wasActive = false;
  const parameterDisplays = new Map<number, (value: number, actual: number) => void>();
  const meterDisplays: MeterDisplay[] = [];
  const layerDisplays = new Map<SegmentTrack, LevelDisplay>();
  // Every render describes the cue's versions; the same cue is described once.
  const describe = variationDescriber();

  const currentMix = () => mixSettings(selection.draft, selection.draft.custom, solos);

  function applyVersionsPaneState() {
    const open = panes.open && Boolean(selection.segment);
    $("#workspace")?.classList.toggle("versions-open", open);
    const pane = $("#versions-pane");
    if (pane) pane.inert = !open;
  }

  function openVersionsPane(tab: "cue" | "shared") {
    panes.toggle(tab);
    if (panes.open && panes.tab === "cue") {
      $("#versions-pane .var-row:has(:checked)")?.scrollIntoView({ block: "nearest" });
    }
  }

  function closeVersionsPane() {
    panes.close();
  }

  // The listener moved a state or game parameter. Playing layers follow it on
  // their own; a switch track that lands on another take needs a restart (or a
  // desk/timeline refresh while paused so the new take is shown right away).
  function applyGameSync(next: GameSync, redraw = false) {
    const player = getPlayer();
    if (player.current)
      next = withParameterGlides({ ...player.sync, parameters: player.sync.parameters ?? {} },
        { ...next, parameters: next.parameters ?? {} }, player.settings, player.ctx.currentTime);
    player.gameSync(next);
    refreshParameterRails();
    const takesChanged = updateTakes();
    playback.applyMix(takesChanged);
    if (redraw) render();
    else {
      if (takesChanged && !playback.playing()) refreshTakesViews();
      refreshLayerLevels();
    }
  }

  function updateTakes() {
    const next = takes(),
      changed = JSON.stringify(next) !== JSON.stringify(selection.variants);
    selection.setVariants(next);
    return changed;
  }

  function refreshParameterRails() {
    const player = getPlayer();
    const actual = syncAt(player.sync, player.ctx?.currentTime ?? 0);
    for (const [id, display] of parameterDisplays)
      display(parameterValue(id, player.sync, player.settings), parameterValue(id, actual, player.settings));
  }

  function refreshLayerLevels() {
    if (!layerDisplays.size || !selection.segment) return;
    const mix = currentMix(), position = playback.elapsed();
    for (const [track, display] of layerDisplays) {
      const id = track.id;
      display(
        getPlayer().layerDb(selection.segment, track, selection.variants[id], position, mix),
        Object.hasOwn(selection.draft.levels, id),
        selection.draft.levels[id] ?? authoredDb(id, catalog.nodes),
      );
    }
  }

  function strip(label: string, track: SegmentTrack | null, id: number | null) {
    const editMix = (edit: () => void, changesTake = false) => {
      const enteringManualMix = !selection.draft.custom;
      if (enteringManualMix) {
        selection.draft.custom = true;
        gameStateView?.setCustom(true);
      }
      edit();
      playback.applyMix((enteringManualMix || changesTake) && updateTakes());
    };
    const master = id === null;
    const base = master ? 0 : authoredDb(id, catalog.nodes);
    const level = selection.draft.custom
      ? master
        ? selection.draft.master
        : (selection.draft.levels[id] ?? base)
      : base;
    const layerTakes = track ? availableTakes(track, catalog.media) : [];
    return mixerStrip(label, id, {
      base,
      level,
      registerMeters: display => meterDisplays.push(display),
      registerLevel: (display) => { if (track) layerDisplays.set(track, display); },
      custom: selection.draft.custom,
      muted: !master && selection.draft.mutes.includes(id),
      solo: !master && solos.has(id),
      takes: layerTakes,
      activeTake: master ? undefined : (selection.variants[id] ?? layerTakes[0]),
      onTake: master
        ? null
        : (takeId) => {
            editMix(() => setTake(selection.draft, id, takeId), true);
            render();
          },
      onLevel: (v) => {
        editMix(() => setLevel(selection.draft, id, v));
        refreshLayerLevels();
      },
      onRelease: () => {
        const draft = selection.draft;
        setLevel(draft, id, undefined);
        draft.custom = Boolean(Object.keys(draft.levels).length || Object.keys(draft.takes).length ||
          draft.master || draft.mutes.length || solos.size);
        gameStateView?.setCustom(draft.custom);
        playback.applyMix(false);
        refreshLayerLevels();
      },
      onMute: () => !master && editMix(() => toggleMute(selection.draft, id)),
      onSolo: () => !master && editMix(() => toggleSolo(solos, id)),
      refresh: render,
    });
  }

  function downloadSelection() {
    const options = selectionDownload({
      selection,
      media: catalog.media,
      nodes: catalog.nodes,
      player: getPlayer(),
      mix: currentMix(),
    });
    if (!options) return onStatus("Select a variation with audio to download.");
    openDownload(options);
  }

  function seekTo(seconds: number) {
    const auditioning = playback.auditioning();
    playback.seek(seconds);
    if (auditioning) return;
    libraryTransport?.update(seconds, (selection.segment?.durationMs || 0) / 1000);
    updatePlayheads(seconds);
    refreshLayerLevels();
  }

  function updatePlayheads(seconds: number) {
    const dur = (selection.segment?.durationMs || 0) / 1000;
    const pct = dur > 0 ? Math.min(100, Math.max(0, (seconds / dur) * 100)) : 0;
    for (const ph of document.querySelectorAll<HTMLElement>(".playhead")) {
      ph.style.left = pct + "%";
    }
  }

  function buildDesk() {
    meterDisplays.length = 0;
    layerDisplays.clear();
    const desk = el("div", "", "mix-desk");
    selection.segment!.tracks.forEach((t, i) => desk.append(strip("L" + (i + 1), t, t.id)));
    desk.append(strip("Master", null, null));
    return desk;
  }

  function buildTimeline() {
    return renderTimeline({
      audioAvailable: catalog.audioAvailable,
      segment: selection.segment!,
      media: catalog.media,
      variants: selection.variants,
      name: selection.selected.name,
      position: playback.elapsed(),
      open: panes.timelineOpen,
      onToggleOpen: (open) => {
        panes.setTimelineOpen(open);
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
    // Only the desk and timeline are rebuilt: keep the desk's scroll and the
    // focus of a control in them.
    const view = captureViewState({ panel: $("#detail"), activeElement: document.activeElement });
    if (currentDesk) currentDesk.replaceWith(buildDesk());
    const currentTimeline = $("#detail .timeline-section");
    if (currentTimeline) currentTimeline.replaceWith(buildTimeline());
    view.restore();
  }

  function render() {
    gameStateView = null;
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
    const historyProps = getLinks()?.controls() ?? {
      canBack: selection.history.canBack(),
      canForward: selection.history.canForward(),
      previous: selection.history.previous(),
      next: selection.history.next(),
      onBack: () => selection.navigateHistory(-1),
      onForward: () => selection.navigateHistory(1),
    };

    const frag = document.createDocumentFragment();
    libraryTransport = transportView(selection.selected, selection.segment, {
      audioAvailable: catalog.audioAvailable,
      position: playback.position(),
      duration: playback.duration(),
      running: playback.running(),
      auditioning: playback.auditioning(),
      onShowTracks,
      onToggle: () => playback.toggle(),
      looping: playback.looping(),
      onStop: playback.stop,
      onSeek: seekTo,
      onDownload: downloadSelection,
    });
    frag.append(libraryTransport.root);

    const items = selection.segment
      ? describe(selection.choices, { resolve, nodes: catalog.nodes, media: catalog.media })
      : [];
    const varPanel = renderVariationPanel({
      choices: selection.choices,
      segment: selection.segment ?? null,
      items,
      paneOpen: panes.open,
      paneTab: panes.tab,
      sharedCount: shared.length,
      history: historyProps,
      onOpenPane: openVersionsPane,
      onSelect: selectVariation,
    });
    if (selection.segment) {
      if (varPanel) frag.append(varPanel);

      const player = getPlayer();
      gameStateView = gameSyncView(selection.segment, {
        custom: selection.draft.custom,
        nodes: catalog.nodes,
        settings: player.settings,
        sync: { ...player.sync, groups: player.sync.groups ?? {}, parameters: player.sync.parameters ?? {} },
        baseline: impliedFor(selection.segment.id, catalog.baseline) ?? catalog.baseline,
        onChange: applyGameSync,
        onReset: (startingState: GameSync) => {
          resetDraft(selection.draft);
          solos.clear();
          applyGameSync(startingState, true);
        },
        registerParameter: (id: number, display: (value: number, actual: number) => void) => parameterDisplays.set(id, display),
        onPlayInMusicLogic: getLive()?.playFromLibrary ?? null,
        canPlayInMusicLogic: (sync: GameSync) =>
          typeof selection.segment?.id === "number" && Boolean(getLive()?.session?.libraryStart(selection.segment.id, sync)),
      });
      frag.append(gameStateView.root);
      refreshParameterRails();

      frag.append(buildDesk(), buildTimeline());
    }

    panel.replaceChildren(frag);
    applyVersionsPaneState();
    if (versionsPane) {
      if (panes.open && selection.segment) {
        renderVersionsPane(versionsPane, {
          items,
          segment: selection.segment,
          cueId: selection.selected.id,
          tab: panes.tab,
          shared,
          sharedQuery: selection.sharedQuery,
          expandedShared: selection.expandedShared,
          filter: selection.varFilter,
          onSelectTab: (tab) => {
            panes.selectTab(tab);
          },
          onClose: closeVersionsPane,
          onSelect: selectVariation,
          onOpenCue: (cue, versionId) => selection.choose(cue, versionId),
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
  }

  // Draws the panel again whenever the selection or playback says there is
  // news, or a pane opens, closes or changes tab. Returns the effect's stop.
  function mount() {
    let first = true;
    return effect(() => {
      void [selection.news.value, playback.news.value, panes.open, panes.tab, panes.timelineOpen];
      if (first) first = false;
      else untracked(render);
    });
  }

  async function changeVariation(id: ChoiceId | null | undefined) {
    if (id == null || !selection.segment || selection.segment.id === id) return;
    if (playback.playing()) {
      selection.setSegment(id, { renderNow: false });
      await playback.play(0);
    } else {
      playback.stop();
      selection.setSegment(id);
      onStatus("");
    }
  }

  // Entry point for every UI caller: plain click and key handlers have no catch.
  function selectVariation(id: ChoiceId | null | undefined) {
    return changeVariation(id).catch((err) => onStatus(err.message));
  }

  // The Library's part of the audio pump (audio/pump.ts): glides settle and
  // can switch takes, and the player is fed and its end noticed. Draws
  // nothing; answers whether anything moves, so the frame clock is woken.
  let takesStale = false,
    lastTick: ReturnType<Playback["tick"]> = { voice: null, loop: null, active: false };
  function pump() {
    const player = getPlayer();
    const gliding = Boolean(player.sync?.glides);
    if (gliding) {
      if (selection.segment && !playback.busy() && updateTakes()) {
        playback.applyMix(true);
        if (!playback.playing()) takesStale = true;
      }
      playback.settleGlides();
    }
    lastTick = playback.tick();
    return lastTick.active || gliding;
  }

  // The Library's part of the frame clock (ui/frame.ts): the parameter rails
  // while glides move them, and the transport, playheads, layer levels and
  // meters while something plays. Answers whether it still moves.
  function frame() {
    const player = getPlayer();
    const gliding = Boolean(player.sync?.glides);
    if (gliding) refreshParameterRails();
    if (takesStale) {
      takesStale = false;
      refreshTakesViews();
    }
    const { voice: v, loop, active } = lastTick;
    if (!active && !wasActive) {
      // Paused or stopped, a glide still moves the levels the faders show.
      if (gliding) refreshLayerLevels();
      return gliding;
    }
    wasActive = active;
    refreshLayerLevels();
    const dt = playback.playhead();
    const totalDuration = playback.duration();
    if (libraryTransport?.update(dt, totalDuration) && !loop && !playback.auditioning())
      updatePlayheads(dt);
    const readPeak = (key: MeterKey) => {
      if (!active) return 0;
      if (key === "left") return peak(player.stereo?.[0]);
      if (key === "right") return peak(player.stereo?.[1]);
      return peak(v?.meters?.get(key));
    };
    for (const display of meterDisplays) display(readPeak);
    return active || gliding;
  }

  return {
    mount,
    render,
    pump,
    frame,
    currentMix,
    applyGameSync,
    selectVariation,
    closeVersionsPane,
  };
}
