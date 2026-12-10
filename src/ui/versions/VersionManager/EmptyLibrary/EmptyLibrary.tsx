// What the dialog shows with no version saved: how to get one.
import type { ManagerWording } from "../types.ts";
import { Button } from "../../../primitives/Button/Button.tsx";
import * as styles from "./EmptyLibrary.module.css";

export function EmptyLibrary({ wording, onAddInstall, onImport }: { wording: ManagerWording; onAddInstall: () => void; onImport: () => void }) {
  return (
    <div class={styles.root}>
      <p class={styles.title}>No music libraries indexed yet</p>
      <p class={styles.copy}>{wording.emptyCopy}</p>
      <div class={styles.actions}>
        <Button size="welcome" variant="primary" title={wording.addInstallTitle} onClick={onAddInstall}>{wording.emptyAddInstall}</Button>
        <Button size="welcome" onClick={onImport}>↑ Import music index (.json.gz or .json)</Button>
      </div>
    </div>
  );
}
