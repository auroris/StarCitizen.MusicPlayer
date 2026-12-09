// A row's buttons: compare against it (not on the selected row, nor with no
// other version), export it, and remove it, which waits for a second click
// (`armed`) and is refused for the version open. A published version has
// only the first.
import type { VersionEntry } from "../../model.ts";

interface Props {
  entry: VersionEntry; selected: VersionEntry | null; isSelected: boolean; isBaseline: boolean; armed: boolean; many: boolean;
  onCompare: () => void; onExport: () => void; onRemove: () => void;
}

export function RowActions({ entry, selected, isSelected, isBaseline, armed, many, onCompare, onExport, onRemove }: Props) {
  return (
    <div class="vm-row-actions">
      {!isSelected && many && (
        <button
          type="button" class={"vm-compare-btn" + (isBaseline ? " is-active" : "")} onClick={onCompare}
          title={isBaseline ? "Stop comparing against this version" : `Compare ${selected?.label ?? "selected version"} against ${entry.label}`}
        >{isBaseline ? "Comparing ✓" : "Compare"}</button>
      )}
      {!entry.published && <button type="button" class="ghost-btn" title={`Export ${entry.label} as JSON`} onClick={onExport}>Export</button>}
      {!entry.published && (
        <button
          type="button" class={"ghost-btn vm-remove-btn" + (armed ? " armed" : "")} disabled={entry.isActive} onClick={onRemove}
          aria-label={(armed ? "Confirm: Remove " : "Remove ") + entry.label}
          title={entry.isActive ? "Cannot remove the currently open version" : armed ? `Click again to remove ${entry.label}` : `Remove ${entry.label} from saved versions`}
        >{armed ? "Remove?" : "✕"}</button>
      )}
    </div>
  );
}
