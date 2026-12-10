// A small tag beside a name: "3v", "New cue".
import * as styles from "./Badge.module.css";

export const Badge = ({ text, title, class: placement }: { text: string; title?: string; class?: string }) => <span class={[styles.root, placement].filter(Boolean).join(" ")} title={title}>{text}</span>;
