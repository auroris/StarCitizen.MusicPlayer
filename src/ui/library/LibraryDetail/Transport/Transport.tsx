// The transport: the track's title and Export over Play, Stop and the seek
// bar (or, for a loop, its time). `read()` gives the position and length on
// each frame.
import type { LibraryCue } from "../../../../catalog/library.ts";
import { PlayButton } from "../../../primitives/PlayButton/PlayButton.tsx";
import { SeekBar } from "../../../primitives/SeekBar/SeekBar.tsx";
import { TrackTitle } from "./TrackTitle/TrackTitle.tsx";
import { LoopReadout } from "./LoopReadout/LoopReadout.tsx";
import { showsSeekBar, transportPlayState } from "./model.ts";
import { Button } from "../../../primitives/Button/Button.tsx";
import { TransportPanel } from "../../../primitives/TransportPanel/TransportPanel.tsx";

interface Props {
  cue: LibraryCue;
  hasSegment: boolean;
  audioAvailable: boolean;
  running: boolean;
  looping: boolean;
  auditioning: boolean;
  read: () => { position: number; duration: number };
  sidebarCollapsed?: boolean;
  onShowTracks?: () => void;
  onToggle: () => void;
  onStop: () => void;
  onSeek: (seconds: number) => void;
  onDownload: () => void;
}

export function Transport({ cue, hasSegment, audioAvailable, running, looping, auditioning, read, sidebarCollapsed, onShowTracks, onToggle, onStop, onSeek, onDownload }: Props) {
  const play = transportPlayState({ audioAvailable, running, looping, auditioning });
  return (
    <TransportPanel title={<TrackTitle sidebarCollapsed={sidebarCollapsed} name={cue.name}
      context={cue.locations.size ? [...cue.locations].join(" · ") : undefined} onShowTracks={onShowTracks} />}
      actions={audioAvailable && <Button variant="ghost" onClick={onDownload}>↓ Export track</Button>}>
      <PlayButton text={play.text} title={play.title} disabled={play.disabled} onPress={onToggle} />
      <Button size="icon" title="Stop" aria-label="Stop" disabled={play.disabled} onClick={onStop}>■</Button>
      {showsSeekBar({ segment: hasSegment, looping, auditioning })
        ? <SeekBar label="Seek" read={read} onSeek={onSeek} />
        : <LoopReadout text={looping ? "Looping embedded region" : ""} read={read} />}
    </TransportPanel>
  );
}
