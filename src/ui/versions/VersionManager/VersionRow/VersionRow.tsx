// One saved version: a radio (its info) with the channel, build and tags,
// and its buttons. A click on the row selects it and a double-click opens
// it; clicks on its buttons do neither. Enter or Space selects; Up and Down
// move the selection and the focus to the next row, round the list.
import type { VersionEntry } from "../model.ts";
import { Pill } from "./Pill/Pill.tsx";
import { RowActions } from "./RowActions/RowActions.tsx";
import * as styles from "./VersionRow.module.css";

interface Props {
  entry: VersionEntry; selected: VersionEntry | null; isSelected: boolean; isBaseline: boolean; armed: boolean; many: boolean;
  /** Takes the tab stop: the selected row, or the first where none is. */
  tabStop: boolean;
  onSelect: () => void; onActivate: () => void; onStep: (step: number, from: HTMLElement) => void;
  onCompare: () => void; onExport: () => void; onRemove: () => void;
}

const onButton = (event: Event) => event.target instanceof Element && event.target.closest("button");

export function VersionRow(props: Props) {
  const { entry, isSelected, isBaseline, tabStop, onSelect, onActivate, onStep } = props;
  return (
    <div
      class={styles.root} data-baseline={isBaseline ? "" : undefined}
      onClick={(event) => onButton(event) || onSelect()}
      onDblClick={(event) => onButton(event) || onActivate()}
    >
      <div
        class={styles.info} role="radio" aria-checked={isSelected} aria-label={`${entry.channel} ${entry.build}`} tabIndex={tabStop ? 0 : -1}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onSelect();
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            onStep(event.key === "ArrowDown" ? 1 : -1, event.currentTarget);
          }
        }}
      >
        <div class={styles.top}>
          <span class={styles.radio} />
          <span class={styles.channel} data-tone={entry.tone}>{entry.channel}</span>
          <span class={styles.build}>{entry.build}</span>
          {entry.isActive && <Pill kind="open" text="Open" />}
          {isBaseline && <Pill kind="baseline" text="Baseline" />}
        </div>
        <div class={styles.sub}>
          {entry.hasAudio ? <Pill kind="audio" text="Audio" /> : <Pill kind="index" text="Index only" />}
          <span class={styles.meta} title={entry.folder || entry.subtitle}>{entry.subtitle}</span>
        </div>
      </div>
      <RowActions {...props} />
    </div>
  );
}
