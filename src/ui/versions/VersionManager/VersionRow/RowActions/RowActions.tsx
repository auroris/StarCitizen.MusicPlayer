// A row's buttons: compare against it (not on the selected row, nor with no
// other version), export it, and remove it, which waits for a second click
// (`armed`) and is refused for the version open. A published version has
// only the first.
import type { VersionEntry } from "../../model.ts";
import { Button } from "../../../../primitives/Button/Button.tsx";

interface Props {
  entry: VersionEntry; selected: VersionEntry | null; isSelected: boolean; isBaseline: boolean; armed: boolean; many: boolean;
  onCompare: () => void; onExport: () => void; onRemove: () => void;
}

export function RowActions({ entry, selected, isSelected, isBaseline, armed, many, onCompare, onExport, onRemove }: Props) {
  return (
    <div class="vm-row-actions">
      {!isSelected && many && (
        <Button
          class="vm-compare-btn" aria-pressed={isBaseline} onClick={onCompare}
          title={isBaseline ? "Stop comparing against this version" : `Compare ${selected?.label ?? "selected version"} against ${entry.label}`}
        >{isBaseline ? "Comparing ✓" : "Compare"}</Button>
      )}
      {!entry.published && <Button variant="ghost" title={`Export ${entry.label} as JSON`} onClick={onExport}>Export</Button>}
      {!entry.published && (
        <Button
          variant="ghost" class="vm-remove-btn" data-armed={armed ? "" : undefined} disabled={entry.isActive} onClick={onRemove}
          aria-label={(armed ? "Confirm: Remove " : "Remove ") + entry.label}
          title={entry.isActive ? "Cannot remove the currently open version" : armed ? `Click again to remove ${entry.label}` : `Remove ${entry.label} from saved versions`}
        >{armed ? "Remove?" : "✕"}</Button>
      )}
    </div>
  );
}
