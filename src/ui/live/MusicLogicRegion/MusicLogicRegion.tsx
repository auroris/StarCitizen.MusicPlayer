import type { ComponentChildren } from "preact";
import * as styles from "./MusicLogicRegion.module.css";

export function MusicLogicRegion({ hidden, empty, children }: { hidden?: boolean; empty?: string; children: ComponentChildren }) {
  return <section class={styles.root} aria-label="Music Logic" hidden={hidden}>
    {empty ? <p class={styles.empty}>{empty}</p> : children}
  </section>;
}
