// The saved versions, under a caption: a radio group, one row each.
import type { ManagerActions } from "../types.ts";
import type { VersionEntry } from "../model.ts";
import { VersionRow } from "../VersionRow/VersionRow.tsx";
import * as styles from "./VersionList.module.css";

interface Props {
  entries: VersionEntry[]; selected: VersionEntry | null; baseline: VersionEntry | null; removeArmed: string;
  actions: Pick<ManagerActions, "select" | "activate" | "toggleCompare" | "exportVersion" | "remove">;
}

export function VersionList({ entries, selected, baseline, removeArmed, actions }: Props) {
  // Up and Down: the next row round the list is selected, and its radio
  // focused (the rows stay as they are, so it can be at once).
  const step = (index: number, by: number, from: HTMLElement) => {
    const next = (index + by + entries.length) % entries.length;
    actions.select(entries[next].id);
    from.closest('[role=radiogroup]')?.children[next]?.querySelector<HTMLElement>('[role="radio"]')?.focus();
  };
  return (
    <>
      <div class={styles.caption}>
        <span>Select a library version to open</span>
        <span class={styles.hint}>Double-click to open · Drop an index to import</span>
      </div>
      <div class={styles.root} role="radiogroup" aria-label="Saved versions">
        {entries.map((entry, index) => (
          <VersionRow
            key={entry.id} entry={entry} selected={selected}
            isSelected={entry.id === selected?.id} isBaseline={entry.id === baseline?.id}
            armed={!entry.isActive && entry.id === removeArmed} many={entries.length > 1}
            tabStop={entry.id === selected?.id || (!selected && index === 0)}
            onSelect={() => actions.select(entry.id)} onActivate={() => actions.activate(entry.id)}
            onStep={(by, from) => step(index, by, from)}
            onCompare={() => actions.toggleCompare(entry.id)}
            onExport={() => actions.exportVersion(entry.id, entry.label)}
            onRemove={() => actions.remove(entry.id, entry.label)}
          />
        ))}
      </div>
    </>
  );
}
