// Manage versions (connected to its store, version-manager.ts): the saved
// versions to open or compare, and the ways to add one. Opened and closed
// through the store's `isOpen`; inert while `busy`. An index file dropped on
// it is imported.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { managerModel } from "./model.ts";
import type { VersionManagerProps } from "./types.ts";
import { Head } from "./Head/Head.tsx";
import { VersionList } from "./VersionList/VersionList.tsx";
import { CompareBar } from "./CompareBar/CompareBar.tsx";
import { EmptyLibrary } from "./EmptyLibrary/EmptyLibrary.tsx";
import { Footer } from "./Footer/Footer.tsx";
import * as styles from "./VersionManager.module.css";

const hasFiles = (event: DragEvent) => Boolean(event.dataTransfer?.types?.includes("Files"));

export function VersionManager({ vm, actions, wording }: VersionManagerProps) {
  void vm.news.value;
  const { state } = vm, open = vm.isOpen.value;
  const dialog = useRef<HTMLDialogElement | null>(null), file = useRef<HTMLInputElement | null>(null);
  const [dragDepth, setDragDepth] = useState(0);
  useLayoutEffect(() => {
    const element = dialog.current!;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  const view = managerModel({
    versions: state.versions, installs: state.installs, activeId: state.active.id || "", activeFolder: state.active.folder || "",
    audioAvailable: state.audioAvailable, selectedId: state.selectedId, compareId: state.compareId,
    appliedCompareId: state.appliedCompareId, hasLibrary: state.hasLibrary,
  });
  const close = () => vm.close();
  const pickFile = () => file.current?.click();
  return (
    <dialog
      ref={dialog} class={styles.root} aria-labelledby="version-heading" aria-busy={vm.busy.value} tabIndex={-1}
      data-drop-target={dragDepth ? "" : undefined}
      // Closed by Escape, or by the effect above. The event comes a task
      // later: a dialog opened again meanwhile stays open.
      onCancel={() => vm.close()}
      onClose={(event) => {
        setDragDepth(0);
        if (!event.currentTarget.open) vm.close();
      }}
      onDragEnter={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setDragDepth((depth) => depth + 1);
      }}
      onDragOver={(event) => hasFiles(event) && event.preventDefault()}
      onDragLeave={() => setDragDepth((depth) => Math.max(0, depth - 1))}
      onDrop={(event) => {
        setDragDepth(0);
        const dropped = event.dataTransfer?.files?.[0];
        if (!dropped || vm.busy.peek()) return;
        event.preventDefault();
        actions.importFile(dropped);
      }}
    >
      <div inert={vm.busy.value}>
        <Head count={view.count} wording={wording} onAddInstall={actions.addInstall} onImport={pickFile} onClose={close} />
        <input
          ref={file} type="file" accept=".json.gz,.gz,.json" hidden
          onChange={(event) => {
            const picked = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (picked) actions.importFile(picked);
          }}
        />
        <div class={styles.body}>
          {view.entries.length ? (
            <div class={styles.populated}>
              <VersionList entries={view.entries} selected={view.selected} baseline={view.baseline} removeArmed={state.removeArmed} actions={actions} />
              <CompareBar summary={view.summary} onClear={actions.clearCompare} />
            </div>
          ) : (
            <EmptyLibrary wording={wording} onAddInstall={actions.addInstall} onImport={pickFile} />
          )}
        </div>
        <Footer status={state.statusMessage} tone={state.statusTone} primary={view.primary} onClose={close} onCommit={actions.commit} />
      </div>
    </dialog>
  );
}
