// The timeline: a toggle that opens it, over a row per layer with the clips
// of the take it plays. `position()` gives where the music is on each frame
// (null while a loop or a part plays instead); a click on a lane seeks.
import type { PlayableSegment } from "../../../../../types/player.d.ts";
import type { Catalog } from "../../../../../types/catalog.d.ts";
import { useMemo } from "preact/hooks";
import { playheadLeft, timelineRows, type Part } from "./model.ts";
import { TimelineRow } from "./TimelineRow/TimelineRow.tsx";
import { buttonProps } from "../../../primitives/Button/Button.tsx";
import * as styles from "./Timeline.module.css";

interface Props {
  segment: PlayableSegment;
  media: Catalog["media"];
  variants: Record<number, number>;
  audioAvailable: boolean;
  open: boolean;
  position: () => number | null;
  onToggleOpen: (open: boolean) => void;
  onSeek: (seconds: number) => void;
  onListen: (path: string) => void;
  onLoop: (sourceID: number) => void;
  onExport: (part: Part) => void;
}

export function Timeline({ segment, media, variants, audioAvailable, open, position, onToggleOpen, onSeek, onListen, onLoop, onExport }: Props) {
  const durationMs = segment.durationMs || 1;
  const rows = useMemo(() => open ? timelineRows(segment, media, variants, audioAvailable) : [], [open, segment, media, variants, audioAvailable]);
  const playhead = () => {
    const at = position();
    return at === null ? null : playheadLeft(at, durationMs);
  };
  return (
    <div class={styles.root}>
      <div class={styles.timelineHead}>
        <button {...buttonProps({ class: styles.timelineToggle })} aria-expanded={open ? "true" : "false"} onClick={() => onToggleOpen(!open)}>
          {(open ? "▾ " : "▸ ") + `Timeline & Clips (${segment.tracks.length} layers)`}
        </button>
      </div>
      {open && (
        <div class={styles.timelineGrid}>
          {rows.map((row) => (
            <TimelineRow key={row.label} row={row} playhead={playhead} onSeek={(fraction) => onSeek((fraction * durationMs) / 1000)}
              onListen={(part) => onListen(part.path)} onLoop={(part) => onLoop(part.sourceID)} onExport={onExport} />
          ))}
        </div>
      )}
    </div>
  );
}
