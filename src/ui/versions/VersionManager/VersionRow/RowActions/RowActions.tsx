// A row's buttons: compare against it (not on the selected row, nor with no
// other version), export it, and remove it, which waits for a second click
// (`armed`) and is refused for the version open. A published version has
// only the first.
import type { VersionEntry } from "../../model.ts";
import { Button, buttonProps } from "../../../../primitives/Button/Button.tsx";
import * as styles from "./RowActions.module.css";

interface Props {
  entry: VersionEntry; selected: VersionEntry | null; isSelected: boolean; isBaseline: boolean; armed: boolean; many: boolean;
  onCompare: () => void; onExport: () => void; onRemove: () => void;
}

export function RowActions({ entry, selected, isSelected, isBaseline, armed, many, onCompare, onExport, onRemove }: Props) {
  return (
    <div class={styles.root}>
      {!isSelected && many && (
        <button {...buttonProps({ class: styles.compare, size: "row" })} aria-pressed={isBaseline} onClick={onCompare}
          title={isBaseline ? "Stop comparing against this version" : `Compare ${selected?.label ?? "selected version"} against ${entry.label}`}
        >{isBaseline ? "Comparing ✓" : "Compare"}</button>
      )}
      {!entry.published && <Button size="row" variant="ghost" title={`Export ${entry.label} as JSON`} onClick={onExport}>Export</Button>}
      {!entry.published && (
        <button {...buttonProps({ class: styles.remove, variant: "ghost", size: "row" })} data-armed={armed ? "" : undefined} disabled={entry.isActive} onClick={onRemove}
          aria-label={(armed ? "Confirm: Remove " : "Remove ") + entry.label}
          title={entry.isActive ? "Cannot remove the currently open version" : armed ? `Click again to remove ${entry.label}` : `Remove ${entry.label} from saved versions`}
        >{armed ? "Remove?" : "✕"}</button>
      )}
    </div>
  );
}
