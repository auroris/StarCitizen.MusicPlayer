// A layer's row in the timeline: its label, its lane, and its recordings.
import type { Part, TimelineRowModel } from "../model.ts";
import { Lane } from "./Lane/Lane.tsx";
import { RowActions } from "./RowActions/RowActions.tsx";
import * as styles from "./TimelineRow.module.css";

interface Props {
  row: TimelineRowModel;
  playhead: () => number | null;
  onSeek: (fraction: number) => void;
  onListen: (part: Part) => void;
  onLoop: (part: Part) => void;
  onExport: (part: Part) => void;
}

export function TimelineRow({ row, playhead, onSeek, onListen, onLoop, onExport }: Props) {
  return (
    <div class={styles.root}>
      <span class={styles.label} title={row.title}>{row.label}</span>
      <Lane clips={row.clips} playhead={playhead} onSeek={onSeek} />
      <RowActions parts={row.parts} onListen={onListen} onLoop={onLoop} onExport={onExport} />
    </div>
  );
}
