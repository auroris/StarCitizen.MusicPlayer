// Where the music is along a lane: `left()` gives the percentage on each
// frame, or null to leave it where it is.
import { useRef } from "preact/hooks";
import { useFrame } from "../../../../../../use-frame.ts";
import * as styles from "./Playhead.module.css";

export function Playhead({ left }: { left: () => number | null }) {
  const head = useRef<HTMLSpanElement>(null);
  useFrame(() => {
    const at = left();
    if (at === null || !head.current) return;
    const value = at + "%";
    if (head.current.style.left !== value) head.current.style.left = value;
  });
  return <span ref={head} role="img" aria-label="Playhead" class={styles.root} />;
}
