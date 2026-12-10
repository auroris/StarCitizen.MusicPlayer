// The export dialog (connected to the export store, state/exporter.ts):
// open while the store has a selection, with its name, the format to save it
// in, and how the save goes. Escape, Close or a finished save closes it, and
// the browser gives the focus back to what opened it.
import { useLayoutEffect, useRef } from "preact/hooks";
import type { ExportStore } from "../../../state/exporter.ts";
import { FormatSelect } from "./FormatSelect/FormatSelect.tsx";
import { ExportStatus } from "./ExportStatus/ExportStatus.tsx";
import { Button } from "../../primitives/Button/Button.tsx";
import * as styles from "./ExportDialog.module.css";

export function ExportDialog({ exporter }: { exporter: ExportStore }) {
  const dialog = useRef<HTMLDialogElement | null>(null);
  const target = exporter.target.value, busy = exporter.busy.value;
  useLayoutEffect(() => {
    const element = dialog.current!;
    if (target && !element.open) element.showModal();
    if (!target && element.open) element.close();
  }, [target]);
  return (
    <dialog
      ref={dialog} aria-labelledby="export-title"
      // The event comes a task after the close: a dialog opened again
      // meanwhile stays open.
      onClose={(event) => event.currentTarget.open || exporter.close()}
    >
      <form method="dialog">
        <h2 id="export-title">Export...</h2>
        <p>{target?.name}</p>
        <FormatSelect options={exporter.options.value} value={exporter.format.value} disabled={busy} onChange={(value) => (exporter.format.value = value)} />
        <ExportStatus text={exporter.status.value} />
        <div class={styles.controls}>
          <Button variant="primary" disabled={busy} onClick={() => void exporter.save()}>Save file</Button>
          <Button type="submit">Close</Button>
        </div>
      </form>
    </dialog>
  );
}
