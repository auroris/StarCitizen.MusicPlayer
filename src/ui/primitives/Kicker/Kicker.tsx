// A small line of context beside a title: where a track plays, "#2 of 5".
import * as styles from "./Kicker.module.css";

export const Kicker = ({ text }: { text: string }) => <span class={styles.root}>{text}</span>;
