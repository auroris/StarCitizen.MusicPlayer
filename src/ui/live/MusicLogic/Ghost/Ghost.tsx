// The ghost playhead a history line pointed at shows on a seek bar: where it
// happened, with its time, and where its transition lands. `at` null: none.
import { fraction, historyTime } from "../../view-model.ts";
import { Tick } from "../Tick/Tick.tsx";
import * as styles from "./Ghost.module.css";

const left = (seconds: number, duration: number) => (fraction(seconds, duration) * 100).toFixed(2) + "%";

export function Ghost({ at, when, duration }: { at: number | null; when?: number | null; duration: number }) {
  return (
    <>
      <span data-marker="history" class={styles.root} hidden={at == null} style={at == null ? undefined : { left: left(at, duration) }}>
        <span class={styles.time}>{at == null ? "" : historyTime(at)}</span>
      </span>
      <Tick marker="history-landing" landing="pointed" hidden={at == null || when == null}
        style={at == null || when == null ? undefined : { left: left(when, duration) }} />
    </>
  );
}
