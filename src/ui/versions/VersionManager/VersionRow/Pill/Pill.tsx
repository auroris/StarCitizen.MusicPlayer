// A row's tag: Open, Baseline, Audio, Index only.
import * as styles from "./Pill.module.css";

export const Pill = ({ kind, text }: { kind: "open" | "baseline" | "audio" | "index"; text: string }) => <span class={styles.root} data-kind={kind}>{text}</span>;
