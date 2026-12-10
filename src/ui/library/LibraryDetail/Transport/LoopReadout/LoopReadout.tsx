// In place of the seek bar: what plays when it cannot be sought (a loop),
// and its time, read on each frame.
import { useRef } from "preact/hooks";
import { useFrame } from "../../../../use-frame.ts";
import { timeLabel } from "../../../../primitives/SeekBar/model.ts";
import * as styles from "./LoopReadout.module.css";

export function LoopReadout({ text, read }: { text: string; read: () => { position: number; duration: number } }) {
  const time = useRef<HTMLSpanElement>(null);
  useFrame(() => {
    const { position, duration } = read(), label = timeLabel(position, duration);
    if (time.current && time.current.textContent !== label) time.current.textContent = label;
  });
  return (
    <>
      <span class={styles.spacer}>{text}</span>
      <span ref={time} class={styles.time} />
    </>
  );
}
