// One history line under a Music Logic entry: pointing at it (or focusing
// it) shows when it happened on its entry's bar and the whole log's;
// clicking it or Enter seeks there. The leading slot holds a dot, or on the
// listener's own lines a × (RemoveX); Delete on the line presses it.
import { useEffect, useRef } from "preact/hooks";
import type { LiveLine } from "../../../../../../../../types/live.d.ts";
import type { Removals } from "../../../../../removal.ts";
import { historyTime, lineFamily, lineText, removeLabel } from "../../../../../view-model.ts";
import { RemoveX } from "./RemoveX/RemoveX.tsx";
import * as styles from "./HistoryLine.module.css";

export function HistoryLine({ line, id, removals, onSeek, onPoint }: {
  /** The removal key: the entry's id and the line's lineKey(). */
  id: string; line: LiveLine; removals: Removals;
  onSeek(at: number): void; onPoint(on: boolean): void;
}) {
  const row = useRef<HTMLLIElement | null>(null);
  const waiting = line.kind === "waiting",
    said = lineText(line),
    removable = !!removeLabel(line),
    armed = removable && removals.armed.value?.key === id ? removals.armed.value : null,
    trial = removable ? removals.tried(id, line) : null;
  useEffect(() => () => removals.forget(id), [id]);
  useEffect(() => removals.check(id));
  const seek = () => !waiting && onSeek(line.at);
  // Focus moving between the line and its × keeps a removal waiting.
  const away = (event: FocusEvent) => armed && !row.current?.contains(event.relatedTarget as Node | null) && removals.disarm();
  return (
    <li ref={row} class={styles.root} data-kind={line.kind ?? "game"} data-family={lineFamily(line)} tabIndex={0}
      aria-label={(waiting ? "Waiting to be heard at " : "Seek to ") + historyTime(line.at) + ": " + said}
      title={waiting ? "Held back until then" : "Seek here"}
      // A click on the × is the ×'s alone.
      onClick={(event) => (event.target as Element).closest("button") || seek()}
      onKeyDown={(event) => {
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        if (event.key === "Escape" && armed) {
          event.preventDefault();
          event.stopPropagation();
          return removals.disarm();
        }
        if (event.key === "Delete" && removable) {
          event.preventDefault();
          return removals.press(id, line);
        }
        // Enter on the × is a click on it.
        if (event.key !== "Enter" || event.target !== row.current) return;
        event.preventDefault();
        seek();
      }}
      onMouseEnter={() => onPoint(true)} onFocus={() => onPoint(true)}
      onMouseLeave={() => {
        onPoint(false);
        if (armed) removals.disarm();
      }}
      onBlur={(event) => {
        onPoint(false);
        away(event);
      }}>
      <span class={styles.mark} data-removable={removable ? "" : undefined} aria-hidden={removable ? undefined : "true"}>
        {removable && (
          <RemoveX line={line} trial={trial?.result} armed={!!armed}
            onPress={() => removals.press(id, line)}
            onPoint={() => removals.pointAt(id, line)} onLeave={() => removals.stopPointing(id)}
            onTry={() => removals.tryLine(id, line)} onBlur={away} />
        )}
      </span>
      <span class={styles.time}>{historyTime(line.at)}</span>
      <span class={styles.text}>{said}</span>
      {armed && <span class={styles.note} role="status">{armed.note}</span>}
    </li>
  );
}
