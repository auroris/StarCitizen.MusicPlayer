// How many tracks the list shows.
import * as styles from "./Count.module.css";

export const Count = ({ count }: { count: number }) => <span class={styles.root} role="status" aria-label="Track count">{count.toLocaleString()}</span>;
