// A level meter: `peak()` is read on each frame and written to the fill.
import { useRef } from "preact/hooks";
import { useFrame } from "../../use-frame.ts";
import { paintMeter } from "./model.ts";
import * as styles from "./LevelMeter.module.css";

export function LevelMeter({ label, peak }: { label: string; peak: () => number }) {
  const fill = useRef<HTMLDivElement | null>(null);
  useFrame(() => fill.current && paintMeter(fill.current, peak()));
  return (
    <div class={styles.root}>
      <div class={styles.fill} aria-label={label} ref={fill} />
    </div>
  );
}
