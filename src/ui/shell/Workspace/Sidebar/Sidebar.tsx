import type { ComponentChildren, RefObject, CSSProperties } from "preact";
import * as styles from "./Sidebar.module.css";

export function Sidebar({ side, closed, box, style, children }: {
  side: "tracks" | "versions"; closed?: boolean; box?: RefObject<HTMLElement | null>;
  style?: CSSProperties; children: ComponentChildren;
}) {
  const tracks = side === "tracks";
  return (
    <aside class={styles.root} data-side={side} id={tracks ? "sidebar" : undefined}
      aria-label={tracks ? "Track list" : "Versions and shared cues"} ref={box} inert={closed} style={style}>
      {children}
    </aside>
  );
}
