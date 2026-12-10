// The dialog's title with how many versions there are, and its actions:
// add an installation, import an index, close.
import type { ManagerWording } from "../types.ts";
import { Button } from "../../../primitives/Button/Button.tsx";
import * as styles from "./Head.module.css";

export function Head({ count, wording, onAddInstall, onImport, onClose }: {
  count: string; wording: ManagerWording; onAddInstall: () => void; onImport: () => void; onClose: () => void;
}) {
  return (
    <div class={styles.root}>
      <div class={styles.title}>
        <h2 id="version-heading">Manage versions</h2>
        <span class={styles.count}>{count}</span>
      </div>
      <div class={styles.actions}>
        <Button size="standard" title={wording.addInstallTitle} onClick={onAddInstall}>{wording.addInstall}</Button>
        <Button size="standard" title="Import a .json.gz or .json music index" onClick={onImport}>↑ Import index…</Button>
        <Button variant="ghost" size="icon" aria-label="Close" title="Close" onClick={onClose}>✕</Button>
      </div>
    </div>
  );
}
