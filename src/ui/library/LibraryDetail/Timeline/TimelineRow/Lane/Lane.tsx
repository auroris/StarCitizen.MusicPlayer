// A layer's lane: the playhead and the clip bars; a click seeks to where it
// lands (`onSeek` with a fraction of the segment).
import type { ClipBar } from "../../model.ts";
import { laneFraction } from "../../model.ts";
import { Playhead } from "./Playhead/Playhead.tsx";
import * as styles from "./Lane.module.css";

export function Lane({ clips, playhead, onSeek }: { clips: ClipBar[]; playhead: () => number | null; onSeek: (fraction: number) => void }) {
  return (
    <div class={styles.root} title="Click to seek" onClick={(event) => {
      const fraction = laneFraction(event.clientX, event.currentTarget.getBoundingClientRect());
      if (fraction !== null) onSeek(fraction);
    }}>
      <Playhead left={playhead} />
      {clips.map((clip, index) => (
        <span key={index} class={styles.clip} title={clip.title} style={{ left: clip.left + "%", width: clip.width + "%" }} />
      ))}
    </div>
  );
}
