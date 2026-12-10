// A tab's search row: the search box and, while a filter is on, Reset.
// Typing calls `onQuery`; Escape in a box with text clears it (and is kept
// from closing the pane); Reset calls `onReset` and returns to the box.
// `onEnter` sees Enter, and answers whether it used it.
import { useRef } from "preact/hooks";
import { Button } from "../../../primitives/Button/Button.tsx";
import * as styles from "./PaneSearch.module.css";

interface Props {
  label: string;
  placeholder: string;
  query: string;
  filtering: boolean;
  resetTitle: string;
  onQuery: (query: string) => void;
  onReset: () => void;
  onEnter?: (query: string) => boolean;
}

export function PaneSearch({ label, placeholder, query, filtering, resetTitle, onQuery, onReset, onEnter }: Props) {
  const box = useRef<HTMLInputElement>(null);
  return (
    <div class={styles.root}>
      <input ref={box} type="search" class={styles.search} placeholder={placeholder} aria-label={label} value={query}
        onInput={(event) => onQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            if (onEnter?.(event.currentTarget.value)) event.preventDefault();
          } else if (event.key === "Escape" && event.currentTarget.value) {
            event.stopPropagation();
            onQuery("");
          }
        }} />
      <Button size="tiny" title={resetTitle} hidden={!filtering}
        onClick={() => {
          onReset();
          box.current?.focus();
        }}>Reset</Button>
    </div>
  );
}
