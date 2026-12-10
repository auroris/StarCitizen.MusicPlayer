// The Library's detail panel (connected), rendered into #detail: for the
// track selected, its transport, and for the segment open its version bar,
// game state, mixer desk and timeline. Each part reads the store getters it
// shows; those getters read their backing signals directly, so each part
// redraws only when what it shows changes. What moves with the music is drawn
// on the frame clock by the parts themselves.
import type { Panes, Playback, PlayerCatalog, Selection } from "../../../../types/library-ui.d.ts";
import type { GameSync } from "../../../audio/wwise.ts";
import type { Player } from "../../../audio/engine.ts";
import type { Variation } from "../../../catalog/variation-state.ts";
import type { LibraryDetailActions } from "./actions.ts";
import type { Part } from "./Timeline/model.ts";
import { useWake } from "../../use-frame.ts";
import { Transport } from "./Transport/Transport.tsx";
import { VersionBar } from "./VersionBar/VersionBar.tsx";
import { GameState } from "./GameState/GameState.tsx";
import { MixDesk } from "./MixDesk/MixDesk.tsx";
import { Timeline } from "./Timeline/Timeline.tsx";
import { useAppState } from "../../app-context.ts";

type MusicLogicLink = { playFromLibrary?: () => void; session?: { libraryStart: (id: number, sync: GameSync) => unknown } } | null | undefined;

export interface LibraryDetailProps {
  selection: Selection;
  playback: Playback;
  panes: Panes;
  actions: LibraryDetailActions;
  catalog: PlayerCatalog;
  getPlayer: () => Player | undefined;
  /** The open cue's versions, described (the same object while the cue stands). */
  describe: () => Variation[];
  getLive: () => MusicLogicLink;
  onError: (error: unknown) => void;
  onShowTracks: () => void;
  openDownload: (options: { name: string; path: string; channels?: number }) => void;
}

export function LibraryDetail(props: LibraryDetailProps) {
  const { selection, playback, panes, actions, catalog } = props;
  const { layout } = useAppState();
  const wake = useWake();
  const cue = selection.selected, segment = selection.segment;
  if (!cue) return null;
  const seek = (seconds: number) => {
    actions.seek(seconds);
    wake();
  };
  return (
    <>
      <Transport sidebarCollapsed={layout.sidebarCollapsed.value} cue={cue} hasSegment={Boolean(segment)} audioAvailable={catalog.audioAvailable} running={playback.running()}
        looping={playback.looping()} auditioning={playback.auditioning()}
        read={() => ({ position: playback.playhead(), duration: playback.duration() })}
        onShowTracks={props.onShowTracks} onToggle={() => Promise.resolve(playback.toggle()).catch(props.onError)} onStop={playback.stop} onSeek={seek}
        onDownload={actions.download} />
      {segment && (
        <>
          <VersionBar choices={selection.choices} items={props.describe()} segmentId={segment.id} paneOpen={panes.open} paneTab={panes.tab}
            sharedCount={selection.getSharedCues().length} onOpenPane={panes.toggle}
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
  const player = getPlayer(), live = getLive();
  if (!player) return null;
  return (
    <GameState segment={segment} nodes={catalog.nodes} settings={player.settings} sync={selection.sync ?? player.sync} custom={selection.draft.custom}
      baseline={actions.startingState()} read={actions.parameter}
      onChange={selection.applyGameSync} onReset={selection.resetGameState}
      playInMusicLogic={live?.playFromLibrary ? {
        onPlay: live.playFromLibrary,
        can: (sync) => typeof segment.id === "number" && Boolean(live.session?.libraryStart(segment.id, sync)),
      } : undefined} />
  );
}

function DetailDesk({ selection, actions }: SegmentProps) {
  const wake = useWake();
  return (
    <MixDesk strips={actions.strips()} custom={selection.draft.custom} readLayer={actions.layerLevel} peak={actions.peak}
      actions={selection.mix} onMoved={wake} />
  );
}

function DetailTimeline({ selection, playback, panes, catalog, openDownload, onError, segment, onSeek }: SegmentProps & { onSeek: (seconds: number) => void }) {
  const name = selection.selected!.name;
  return (
    <Timeline segment={segment} media={catalog.media} variants={selection.variants} audioAvailable={catalog.audioAvailable}
      open={panes.timelineOpen} position={() => playback.looping() || playback.auditioning() ? null : playback.elapsed()} onToggleOpen={panes.setTimelineOpen} onSeek={onSeek}
      onListen={(path) => playback.listen(path).catch(onError)} onLoop={(id) => playback.loop(id).catch(onError)}
      onExport={(part: Part) => openDownload({ name: name + " - " + part.sourceID, path: part.path, channels: part.channels })} />
  );
}
