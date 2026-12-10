// The status line: the last thing the player had to say.
import * as styles from "./StatusLine.module.css";

export const StatusLine = ({ text }: { text: string }) => <small class={styles.root} role="status">{text}</small>;
