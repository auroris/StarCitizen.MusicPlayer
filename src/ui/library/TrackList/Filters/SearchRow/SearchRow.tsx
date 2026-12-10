// The search box, and the button that folds the track list away.
import { Button } from "../../../../primitives/Button/Button.tsx";
import * as styles from "./SearchRow.module.css";

export function SearchRow({ query, onQuery, onCollapse }: { query: string; onQuery: (text: string) => void; onCollapse: () => void }) {
  return (
    <div class={styles.root}>
      <input type="search" aria-label="Search tracks" placeholder="Search tracks…" value={query}
        onInput={(event) => onQuery(event.currentTarget.value)} />
      <Button size="icon" title="Collapse track list (Ctrl+B)" aria-label="Collapse track list" onClick={onCollapse}>◂</Button>
    </div>
  );
}
