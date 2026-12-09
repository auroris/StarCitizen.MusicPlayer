// The dialog's title with how many versions there are, and its actions:
// add an installation, import an index, close.
import type { ManagerWording } from "../types.ts";

export function Head({ count, wording, onAddInstall, onImport, onClose }: {
  count: string; wording: ManagerWording; onAddInstall: () => void; onImport: () => void; onClose: () => void;
}) {
  return (
    <div class="vm-head">
      <div class="vm-title-wrap">
        <h2 id="version-heading">Manage versions</h2>
        <span class="vm-count">{count}</span>
      </div>
      <div class="vm-head-actions">
        <button type="button" title={wording.addInstallTitle} onClick={onAddInstall}>{wording.addInstall}</button>
        <button type="button" title="Import a .json.gz or .json music index" onClick={onImport}>↑ Import index…</button>
        <button type="button" class="icon-btn ghost-btn" aria-label="Close" title="Close" onClick={onClose}>✕</button>
      </div>
    </div>
  );
}
