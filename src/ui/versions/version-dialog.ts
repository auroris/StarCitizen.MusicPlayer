// Manage versions' actions, over its store (state/version-manager.ts), with
// the dialog (VersionManager/) rendered into `container`. Built by host code
// before the app: the desktop app's startup, or the web player's versions.
import { h, render } from "preact";
import "@preact/signals";
import { encodeSnapshot, readSnapshot } from "../../catalog/index-snapshot.ts";
import { downloadBlob } from "../../export/downloads.ts";
import { VersionManager } from "./VersionManager/VersionManager.tsx";
import { DESKTOP_WORDING, type ManagerActions, type ManagerWording } from "./VersionManager/types.ts";

import type { VersionStore, VersionInfo } from "../../catalog/version-store.ts";
import type { versionManagerState } from "../../state/version-manager.ts";
import type { Compare } from "../../../types/hosts.d.ts";
import type { Shell } from "../../state/shell.ts";
type Action = () => unknown;

// `shell` is given the way to open the dialog, for the header. `wording`:
// what the add buttons and the empty library say on this host.
export function versionDialog({ db, vm, shell, addInstall, openVersion, refreshVersions, prepareSelection, wording = DESKTOP_WORDING, container = document.querySelector("#version-manager-root")! }: {
  db: VersionStore; vm: ReturnType<typeof versionManagerState>; shell: Pick<Shell, "openVersions">; addInstall: Action; openVersion(id: string): unknown;
  refreshVersions?(): Promise<VersionInfo[]>; prepareSelection?(id: string, baseline: string): Promise<void>;
  wording?: ManagerWording; container?: Element;
}) {
  const state = vm.state;
  let onCompare: Compare | undefined;

  function openManager() {
    vm.open();
    // The list read again: the dialog shows it, unless it was closed meanwhile.
    if (refreshVersions) run(async () => {
      state.versions = await refreshVersions();
      if (vm.isOpen.peek()) vm.open();
    });
  }

  // Actions wait while a file or an installation is being read.
  let busyDepth = 0;
  async function run(action: Action) {
    busyDepth++;
    vm.busy.value = true;
    try {
      await action();
    } catch (e) {
      vm.setStatus(e instanceof Error ? e.message : String(e), "error");
    } finally {
      busyDepth = Math.max(0, busyDepth - 1);
      if (!busyDepth) vm.busy.value = false;
    }
  }

  async function applyComparison() {
    const { info, older } = await vm.loadComparison();
    onCompare?.(older ?? null, info?.label ?? "");
  }

  function commitSelection() {
    return run(async () => {
      await prepareSelection?.(state.selectedId, state.compareId);
      const next = vm.commit(Boolean(onCompare));
      if (next === "none") return;
      if (next === "reopen") await openVersion(state.selectedId);
      if (next === "apply") await applyComparison();
      vm.close();
    });
  }

  const actions: ManagerActions = {
    select: (id) => void vm.select(id),
    activate(id) {
      vm.activate(id);
      commitSelection();
    },
    toggleCompare: (id) => void vm.toggleCompare(id),
    exportVersion(id, label) {
      run(async () => {
        const data = await db.get(id);
        if (!data) throw Error("Saved music index is unavailable.");
        downloadBlob(await encodeSnapshot(data), "Music index " + label + ".json.gz");
        vm.setStatus("Exported " + label, "info");
      });
    },
    // The first click arms the removal (the button keeps the focus, being
    // the same button); the second goes ahead.
    remove(id, label) {
      if (id === state.active.id || !vm.armRemove(id, label)) return;
      run(async () => {
        if ((await vm.remove(id)) && onCompare) await applyComparison();
        vm.setStatus("Removed " + label);
      });
    },
    clearCompare: () => vm.clearCompare(),
    commit: () => void commitSelection(),
    addInstall: () => void run(addInstall),
    importFile: (file) => void run(async () => vm.importSnapshot(await readSnapshot(file))),
  };

  render(h(VersionManager, { vm, actions, wording }), container);
  shell.openVersions.value = openManager;

  return {
    openManager,
    setAudioAvailable(value: boolean) {
      state.audioAvailable = value;
      vm.refresh();
    },
    async setupComparison(change: Compare) {
      onCompare = change;
      state.hasLibrary = true;
      await applyComparison();
    },
  };
}
