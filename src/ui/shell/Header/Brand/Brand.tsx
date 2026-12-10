// The player's name and mark, at the left of the header.
import * as styles from "./Brand.module.css";

export const Brand = () => (
  <div class={styles.root}>
    <b class={styles.logo} aria-hidden="true">◈</b> SC MUSIC
  </div>
);
