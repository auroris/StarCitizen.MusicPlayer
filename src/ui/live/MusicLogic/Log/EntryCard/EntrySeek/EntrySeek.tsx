// An entry's seek bar, with its ticks and the ghost of the history line
// pointed at. `position()` gives where the entry has got to, on each frame.
import type { ComponentChildren } from "preact";
import type { LiveStructure } from "../../../../../../../types/live.d.ts";
import { SeekBar } from "../../../../../primitives/SeekBar/SeekBar.tsx";
import { Ticks } from "./Ticks/Ticks.tsx";
import { SeekMarkers } from "../../../SeekMarkers/SeekMarkers.tsx";
import * as styles from "./EntrySeek.module.css";

const TICKS_TITLE = "Blue: entry cue · Yellow: exit cue · Small yellow: decision points, where a change of game input can be heard · Bright: where a change is heard · Thin blue: where it was made · Dashed: the history line pointed at";

export function EntrySeek({ entry, position, onSeek, ghost }: {
  entry: LiveStructure["entries"][number]; position(): number; onSeek(seconds: number): void; ghost: ComponentChildren;
}) {
  return (
    <div class={styles.root}>
      <SeekBar label={"Seek in " + entry.name} wrap wrapTitle={TICKS_TITLE}
        read={() => ({ position: position(), duration: entry.duration })} onSeek={onSeek}>
        <SeekMarkers>
          <Ticks entry={entry} />
          {ghost}
        </SeekMarkers>
      </SeekBar>
    </div>
  );
}
