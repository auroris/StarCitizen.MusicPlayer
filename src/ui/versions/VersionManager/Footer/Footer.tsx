// The dialog's status line, Close, and the primary button: open the version
// selected, apply or clear a comparison, or done.
import type { primaryActionState } from "../model.ts";

export function Footer({ status, tone, primary, onClose, onCommit }: {
  status: string; tone: string; primary: ReturnType<typeof primaryActionState>; onClose: () => void; onCommit: () => void;
}) {
  return (
    <div class="vm-footer">
      <p id="version-status" role="status" class={tone ? "is-" + tone : undefined}>{status}</p>
      <div class="vm-footer-actions">
        <button type="button" onClick={onClose}>Close</button>
        <button type="button" class="primary" disabled={primary.disabled} data-mode={primary.mode} onClick={onCommit}>{primary.label}</button>
      </div>
    </div>
  );
}
