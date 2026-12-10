import type { CSSProperties } from "preact";
import * as styles from "./Tick.module.css";

export function Tick({ marker, landing, hidden, style }: {
  marker?: "decision" | "entry" | "exit" | "history-landing";
  landing?: "planned" | "held" | "pointed" | "applied"; hidden?: boolean; style?: CSSProperties;
}) {
  return <span class={styles.root} data-marker={marker} data-landing={landing} hidden={hidden} style={style} />;
}
