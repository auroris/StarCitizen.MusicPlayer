// The dialog's status line, Close, and the primary button: open the version
// selected, apply or clear a comparison, or done.
import type { primaryActionState } from "../model.ts";
import { Button } from "../../../primitives/Button/Button.tsx";
import * as styles from "./Footer.module.css";

export function Footer({ status, tone, primary, onClose, onCommit }: {
  status: string; tone: string; primary: ReturnType<typeof primaryActionState>; onClose: () => void; onCommit: () => void;
}) {
  return (
    <div class={styles.root}>
      <p class={styles.status} role="status" data-tone={tone || undefined}>{status}</p>
      <div class={styles.actions}>
        <Button size="dialog" onClick={onClose}>Close</Button>
        <Button size="dialog" variant="primary" disabled={primary.disabled} data-mode={primary.mode} onClick={onCommit}>{primary.label}</Button>
      </div>
    </div>
  );
}
