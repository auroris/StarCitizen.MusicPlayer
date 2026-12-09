// The transport: the track's title and Export over Play, Stop and the seek
// bar (or, for a loop, its time). `read()` gives the position and length on
// each frame.
import type { LibraryCue } from "../../../../catalog/library.ts";
import { PlayButton } from "../../../primitives/PlayButton/PlayButton.tsx";
import { SeekBar } from "../../../primitives/SeekBar/SeekBar.tsx";
import { TrackTitle } from "./TrackTitle/TrackTitle.tsx";
import { LoopReadout } from "./LoopReadout/LoopReadout.tsx";
import { showsSeekBar, transportPlayState } from "./model.ts";

interface Props {
  cue: LibraryCue;
  hasSegment: boolean;
  audioAvailable: boolean;
  running: boolean;
  looping: boolean;
  auditioning: boolean;
  read: () => { position: number; duration: number };
  onShowTracks?: () => void;
  onToggle: () => void;
  onStop: () => void;
  onSeek: (seconds: number) => void;
  onDownload: () => void;
}

export function Transport({ cue, hasSegment, audioAvailable, running, looping, auditioning, read, onShowTracks, onToggle, onStop, onSeek, onDownload }: Props) {
  const play = transportPlayState({ audioAvailable, running, looping, auditioning });
  return (
    <div class="transport">
      <div class="transport-head">
        <TrackTitle name={cue.name} locations={cue.locations} onShowTracks={onShowTracks} />
        <div class="transport-actions">
          {audioAvailable && <button type="button" class="ghost-btn" onClick={onDownload}>↓ Export track</button>}
        </div>
      </div>
      <div class="transport-deck">
        <PlayButton text={play.text} title={play.title} disabled={play.disabled} onPress={onToggle} />
        <button type="button" class="icon-btn" title="Stop" aria-label="Stop" disabled={play.disabled} onClick={onStop}>■</button>
        {showsSeekBar({ segment: hasSegment, looping, auditioning })
          ? <SeekBar label="Seek" id="seek" read={read} onSeek={onSeek} />
          : <LoopReadout text={looping ? "Looping embedded region" : ""} read={read} />}
      </div>
    </div>
  );
}
