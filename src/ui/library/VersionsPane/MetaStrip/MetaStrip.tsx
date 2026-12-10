// The strip over a tab's list: how many entries show, and an optional tag
// (the cue's one soundbank, or the version the other cues are matched to).
import * as styles from "./MetaStrip.module.css";

export function MetaStrip({ count, tag }: { count: string; tag?: string }) {
  return (
    <div class={styles.root}>
      <span class={styles.count}>{count}</span>
      {tag && <span class={styles.bankTag}>{tag}</span>}
    </div>
  );
}
