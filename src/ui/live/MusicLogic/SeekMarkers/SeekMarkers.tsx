import type { ComponentChildren } from "preact";
import * as styles from "./SeekMarkers.module.css";

export const SeekMarkers = ({ children }: { children: ComponentChildren }) => <div class={styles.root}>{children}</div>;
