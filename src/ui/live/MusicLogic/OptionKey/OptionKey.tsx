import * as styles from "./OptionKey.module.css";

export const OptionKey = ({ number, selected }: { number: number; selected?: boolean }) => (
  <span class={styles.root} data-selected={selected ? "" : undefined} aria-hidden="true">{number}</span>
);
