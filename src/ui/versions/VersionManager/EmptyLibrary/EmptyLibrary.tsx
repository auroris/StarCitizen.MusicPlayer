// What the dialog shows with no version saved: how to get one.
import type { ManagerWording } from "../types.ts";
import { Button } from "../../../primitives/Button/Button.tsx";

export function EmptyLibrary({ wording, onAddInstall, onImport }: { wording: ManagerWording; onAddInstall: () => void; onImport: () => void }) {
  return (
    <div class="vm-empty">
      <p class="vm-empty-title">No music libraries indexed yet</p>
      <p class="vm-empty-copy">{wording.emptyCopy}</p>
      <div class="vm-empty-actions">
        <Button variant="primary" title={wording.addInstallTitle} onClick={onAddInstall}>{wording.emptyAddInstall}</Button>
        <Button onClick={onImport}>↑ Import music index (.json.gz or .json)</Button>
      </div>
    </div>
  );
}
