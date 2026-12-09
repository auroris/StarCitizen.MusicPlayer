// The Library's detail panel (connected), rendered into #detail: for the
// track selected, its transport, and for the segment open its version bar,
// game state, mixer desk and timeline. Each part reads the store signals it
// shows: the selection's and playback's news redraw the panel, mix news
// the desk and timeline, game state news the game state. What moves with
// the music is drawn on the frame clock by the parts themselves. Where the
// desktop app has no library, it says so and offers Manage versions.
//
// A component drawn with the props it had before is not drawn again
// (@preact/signals), so each part reads the news it follows itself.
import type { Panes, Playback, PlayerCatalog, Selection } from "../../../../types/library-ui.d.ts";
import type { GameSync } from "../../../audio/wwise.ts";
import type { Player } from "../../../audio/engine.ts";
import type { Variation } from "../../../catalog/variation-state.ts";
import type { HistoryControls } from "../variation-model.ts";
import type { LibraryDetailActions } from "./actions.ts";
import type { Part } from "./Timeline/model.ts";
import { useAppState } from "../../app-context.ts";
import { useWake } from "../../use-frame.ts";
import { EmptyState } from "../../primitives/EmptyState/EmptyState.tsx";
import { Transport } from "./Transport/Transport.tsx";
import { VersionBar } from "./VersionBar/VersionBar.tsx";
import { GameState } from "./GameState/GameState.tsx";
import { MixDesk } from "./MixDesk/MixDesk.tsx";
import { Timeline } from "./Timeline/Timeline.tsx";

type MusicLogicLink = { playFromLibrary?: () => void; session?: { libraryStart: (id: number, sync: GameSync) => unknown } } | null | undefined;

export interface LibraryDetailProps {
  selection: Selection;
  playback: Playback;
  panes: Panes;
  actions: LibraryDetailActions;
  catalog: PlayerCatalog;
  getPlayer: () => Player;
  /** The open cue's versions, described (the same object while the cue stands). */
  describe: () => Variation[];
  /** Back and forward: the page's history where it has links, else the selection's. */
  history: () => HistoryControls;
  getLive: () => MusicLogicLink;
  onShowTracks: () => void;
  openDownload: (options: { name: string; path: string; channels?: number }) => void;
  /** The desktop app, which offers Manage versions when no library loads. */
  desktop: boolean;
}

export function LibraryDetail(props: LibraryDetailProps) {
  const { selection, playback, panes, actions, catalog } = props;
  const { catalog: catalogState, shell } = useAppState();
  const wake = useWake();
  void [selection.news.value, playback.news.value];
  if (props.desktop && catalogState.status.value === "error")
    return (
      <EmptyState heading="No music library loaded"
        text={catalogState.error.value || "Add a Star Citizen installation or import a music index to begin."}>
        <button type="button" class="primary" onClick={() => shell.openVersions.value?.()}>Manage versions</button>
      </EmptyState>
    );
  const cue = selection.selected, segment = selection.segment;
  if (!cue) return null;
  const seek = (seconds: number) => {
    actions.seek(seconds);
    wake();
  };
  return (
    <>
      <Transport cue={cue} hasSegment={Boolean(segment)} audioAvailable={catalog.audioAvailable} running={playback.running()}
        looping={playback.looping()} auditioning={playback.auditioning()}
        read={() => ({ position: playback.playhead(), duration: playback.duration() })}
        onShowTracks={props.onShowTracks} onToggle={() => playback.toggle()} onStop={playback.stop} onSeek={seek}
        onDownload={actions.download} />
      {segment && (
        <>
          <VersionBar choices={selection.choices} items={props.describe()} segmentId={segment.id} paneOpen={panes.open} paneTab={panes.tab}
            sharedCount={selection.getSharedCues().length} history={props.history()} onOpenPane={panes.toggle}
            onSelect={(id) => void actions.selectVariation(id)} />
          <DetailGameState {...props} segment={segment} />
          <DetailDesk {...props} segment={segment} />
          <DetailTimeline {...props} segment={segment} onSeek={seek} />
        </>
      )}
    </>
  );
}

type SegmentProps = LibraryDetailProps & { segment: NonNullable<Selection["segment"]> };

function DetailGameState({ selection, actions, catalog, getPlayer, getLive, segment }: SegmentProps) {
  void [selection.news.value, selection.syncNews.value, selection.mixNews.value];
  const player = getPlayer(), live = getLive();
  return (
    <GameState segment={segment} nodes={catalog.nodes} settings={player.settings} sync={player.sync} custom={selection.draft.custom}
      baseline={actions.startingState()} read={actions.parameter}
      onChange={selection.applyGameSync} onReset={selection.resetGameState}
      playInMusicLogic={live?.playFromLibrary ? {
        onPlay: live.playFromLibrary,
        can: (sync) => typeof segment.id === "number" && Boolean(live.session?.libraryStart(segment.id, sync)),
      } : undefined} />
  );
}

function DetailDesk({ selection, actions }: SegmentProps) {
  void [selection.news.value, selection.mixNews.value];
  const wake = useWake();
  return (
    <MixDesk strips={actions.strips()} custom={selection.draft.custom} readLayer={actions.layerLevel} peak={actions.peak}
      actions={selection.mix} onMoved={wake} />
  );
}

function DetailTimeline({ selection, playback, panes, catalog, openDownload, segment, onSeek }: SegmentProps & { onSeek: (seconds: number) => void }) {
  void [selection.news.value, selection.mixNews.value];
  const name = selection.selected.name;
  return (
    <Timeline segment={segment} media={catalog.media} variants={selection.variants} audioAvailable={catalog.audioAvailable}
      open={panes.timelineOpen} position={playback.elapsed} onToggleOpen={panes.setTimelineOpen} onSeek={onSeek}
      onListen={playback.listen} onLoop={playback.loop}
      onExport={(part: Part) => openDownload({ name: name + " - " + part.sourceID, path: part.path, channels: part.channels })} />
  );
}
