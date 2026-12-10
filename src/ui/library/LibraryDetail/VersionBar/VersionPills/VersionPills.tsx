// A button per version, for a cue with a few; the open one marked.
import type { ChoiceId } from "../../../../../catalog/library.ts";
import { buttonProps } from "../../../../primitives/Button/Button.tsx";
import * as styles from "./VersionPills.module.css";

export interface Pill { id: ChoiceId; label: string; active: boolean; title: string }

export function VersionPills({ pills, onSelect }: { pills: Pill[]; onSelect: (id: ChoiceId) => void }) {
  return (
    <div class={styles.root}>
      {pills.map((pill) => (
        <button {...buttonProps({ class: styles.pill })} key={pill.id} aria-pressed={pill.active} title={pill.title} onClick={() => onSelect(pill.id)}>{pill.label}</button>
      ))}
    </div>
  );
}
