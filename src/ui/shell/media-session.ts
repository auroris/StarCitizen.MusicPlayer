// The OS media controls (Media Session API): what they show for the mode and
// selection, and the play/pause/stop/track handlers they call.

// What the media controls show: { metadata, playbackState }, metadata being
// the MediaMetadata fields or null (leave the current metadata as it is).
// snapshot is the Music Logic session's snapshot, or null when there is no
// session; running/storedPosition describe the Library's playback.
import type { LibraryCue, ChoiceId } from "../../catalog/library.ts";
type Model = { metadata: MediaMetadataInit | null; playbackState: MediaSessionPlaybackState };
interface Selection { selected: LibraryCue | null | undefined; segment: { id: ChoiceId } | null | undefined; choices: ChoiceId[] }
interface LiveTransport { session?: { phase: string } | null; transport?: { playPause(): unknown; pause(): unknown; stop(): unknown } }
export function mediaSessionModel({
  liveMode,
  snapshot,
  selected,
  segment,
  choices,
  running,
  storedPosition,
}: Selection & { liveMode: boolean; snapshot?: { current?: { name?: string } | null; phase: string } | null; running: boolean; storedPosition: number }): Model {
  if (liveMode && snapshot) {
    return {
      metadata: {
        title: snapshot.current?.name || "Music Logic",
        artist: "Star Citizen",
        album: "Music Logic",
      },
      playbackState:
        snapshot.phase === "playing"
          ? "playing"
          : snapshot.phase === "paused"
            ? "paused"
            : "none",
    };
  }
  if (!selected) return { metadata: null, playbackState: "none" };
  const versionSuffix =
    choices.length > 1 && segment ? ` (#${choices.indexOf(segment.id) + 1})` : "";
  return {
    metadata: {
      title: selected.name + versionSuffix,
      artist: "Star Citizen",
      album: [...selected.locations].join(" · ") || "Music Library",
    },
    playbackState: running ? "playing" : storedPosition > 0 ? "paused" : "none",
  };
}

const ACTIONS = ["play", "pause", "stop", "previoustrack", "nexttrack"] as const;

// Registers handlers ({ play, pause, stop, previoustrack, nexttrack }) with
// mediaSession and returns { update(model) }. Without a mediaSession (no
// Media Session API) both are no-ops; without MediaMetadata only the
// playback state is set. Actions the browser does not support are skipped.
export function createMediaSession({ mediaSession, MediaMetadata, handlers = {} }: { mediaSession?: MediaSession; MediaMetadata?: typeof globalThis.MediaMetadata | null; handlers?: Partial<Record<(typeof ACTIONS)[number], () => void>> }) {
  if (mediaSession) {
    for (const action of ACTIONS) {
      if (!handlers[action]) continue;
      try {
        mediaSession.setActionHandler(action, handlers[action]!);
      } catch {}
    }
  }
  return {
    update(model: Model) {
      if (!mediaSession) return;
      if (model.metadata && MediaMetadata)
        mediaSession.metadata = new MediaMetadata(model.metadata);
      mediaSession.playbackState = model.playbackState;
    },
  };
}

// The handlers the app registers: in Music Logic they drive its transport
// (`getLive()`: { session, transport } once mounted), in the Library its
// playback and versions. `audioAvailable()`: there is audio to play.
export function mediaSessionHandlers({
  isLive,
  getLive,
  audioAvailable,
  selection,
  playback,
  selectVariation,
  adjacentVariation,
  onStatus,
}: {
  isLive(): boolean; getLive(): LiveTransport | undefined | null; audioAvailable(): boolean; selection: Selection;
  playback: { running(): boolean; play(): Promise<void>; looping(): boolean; auditioning(): boolean; playing(): boolean; stop(): void; pause(): void };
  selectVariation(id: ChoiceId): unknown;
  adjacentVariation(choices: ChoiceId[], id: ChoiceId, delta: number): ChoiceId | null;
  onStatus(message: string): void;
}) {
  const step = (delta: number) => {
    if (!isLive() && selection.choices.length > 1 && selection.segment) {
      const id = adjacentVariation(selection.choices, selection.segment.id, delta);
      if (id !== null) selectVariation(id);
    }
  };
  return {
    play: () => {
      if (!audioAvailable()) return;
      const live = getLive();
      if (isLive()) {
        if (live?.session?.phase !== "playing") live?.transport?.playPause();
      } else if (selection.selected && !playback.running()) {
        playback.play().catch((e) => onStatus(e.message));
      }
    },
    pause: () => {
      if (isLive()) {
        getLive()?.transport?.pause();
      } else if (playback.looping() || playback.auditioning()) {
        playback.stop();
      } else if (playback.playing()) {
        playback.pause();
      }
    },
    stop: () => {
      if (isLive()) getLive()?.transport?.stop();
      else playback.stop();
    },
    previoustrack: () => step(-1),
    nexttrack: () => step(1),
  };
}
