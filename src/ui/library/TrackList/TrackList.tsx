// The track list (connected), rendered into the sidebar's #track-list box,
// which lays out as nothing: its filters over the cues the browse store
// lets through, the selected one checked. A click picks a track (`onPick`);
// a double-click on a row plays it (`onPlay`); the collapse button folds
// the list away (`onCollapse`).
import { useCallback, useLayoutEffect, useMemo, useRef } from "preact/hooks";
import type { ReadonlySignal } from "@preact/signals-core";
import type { LibraryCue } from "../../../catalog/library.ts";
import { useAppState } from "../../app-context.ts";
import { Filters } from "./Filters/Filters.tsx";
import { TrackRow } from "./TrackRow/TrackRow.tsx";
import { NoMatches } from "./NoMatches/NoMatches.tsx";
import * as styles from "./TrackList.module.css";

export interface TrackListProps {
  selected: ReadonlySignal<LibraryCue | null | undefined>;
  onPick: (cue: LibraryCue) => unknown;
  onPlay: () => void;
  onCollapse: () => void;
}

export function TrackList({ selected, onPick, onPlay, onCollapse }: TrackListProps) {
  const { browse, catalog, status } = useAppState();
  const shown = browse.visibleCues.value, changes = browse.changes.value, current = selected.value;
  const visible = useMemo(() => new Set(shown), [shown]);
  const results = useRef<HTMLDivElement | null>(null);
  // Asked to show the selected row (browse.showSelected): once it is drawn
  // checked, it is scrolled to, and focused where asked.
  const request = browse.showRequest.value;
  useLayoutEffect(() => {
    if (!request) return;
    browse.showRequest.value = null;
    const row = results.current?.querySelector<HTMLInputElement>("input:checked");
    if (!row) return;
    if (request.focus) row.focus();
    row.closest("label")?.scrollIntoView?.({ block: "nearest" });
  }, [request]);
  // The row checks itself on a click; where the pick does not move the
  // selection there (it failed, or it was refused), the check goes back.
  const pick = useCallback((cue: LibraryCue, row: HTMLInputElement) => {
    Promise.resolve()
      .then(() => onPick(cue))
      .catch((err) => status.say(err instanceof Error ? err.message : String(err)))
      .finally(() => {
        const actual = selected.peek();
        row.checked = actual === cue;
        if (!row.checked && actual) {
          const previous = results.current?.querySelector<HTMLInputElement>(`input[value="${CSS.escape(String(actual.id))}"]`);
          if (previous) previous.checked = true;
        }
      });
  }, [onPick]);
  return (
    <>
      <Filters browse={browse} regions={catalog.regionOptions.value} onCollapse={onCollapse} />
      <div class={styles.root} role="radiogroup" aria-label="Tracks" ref={results} onDblClick={(event) => event.target instanceof Element && event.target.closest("label") && onPlay()}>
        {browse.sortedCues.value.map((cue) => (
          <TrackRow key={cue.id} cue={cue} change={changes.get(cue.id)} versions={cue.choices.length}
            checked={cue === current} hidden={!visible.has(cue)} onPick={pick} />
        ))}
        {!shown.length && <NoMatches />}
      </div>
    </>
  );
}
