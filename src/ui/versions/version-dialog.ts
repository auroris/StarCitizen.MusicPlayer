import { encodeSnapshot, readSnapshot } from "../../catalog/index-snapshot.ts";
import { renderVersionManager } from "./version-manager-view.ts";
import { downloadBlob } from "../../export/downloads.ts";
import { $ } from "../primitives/ui.ts";

import type { VersionStore, VersionInfo } from "../../catalog/version-store.ts";
import type { versionManagerState } from "./version-manager-state.ts";
import type { Compare } from "../../../types/hosts.d.ts";
type Action = () => unknown;
export function versionDialog({ db, vm, addInstall, openVersion, refreshVersions, prepareSelection }: {
  db: VersionStore; vm: ReturnType<typeof versionManagerState>; addInstall: Action; openVersion(id: string): unknown;
  refreshVersions?(): Promise<VersionInfo[]>; prepareSelection?(id: string, baseline: string): Promise<void>;
}) {
  const dialog = $<HTMLDialogElement>("#version-manager");
  const manage = $<HTMLButtonElement>("#manage-versions");
  const buildBadge = $("#build");
  const file = $<HTMLInputElement>("#index-file");
  const els = {
    count: $("#version-count"),
    populated: $("#vm-populated"),
    empty: $("#vm-empty"),
    list: $("#version-list"),
    compareSummary: $("#vm-compare-summary"),
    clearCompare: $("#clear-compare"),
    openBtn: $<HTMLButtonElement>("#open-version"),
    status: $("#version-status"),
  };
  const state = vm.state;
  let onCompare: Compare | undefined, audioAvailable = false;

  function renderDialog() {
    renderVersionManager(
      els,
      {
        versions: state.versions,
        installs: state.installs,
        activeId: state.active.id || "",
        activeFolder: state.active.folder || "",
        audioAvailable,
        selectedId: state.selectedId,
        compareId: state.compareId,
        appliedCompareId: state.appliedCompareId,
        hasLibrary: Boolean(onCompare),
        statusMessage: state.statusMessage,
        statusTone: state.statusTone,
        removeArmed: state.removeArmed,
      },
      {
        onSelect(id) {
          if (vm.select(id)) renderDialog();
        },
        onActivate(id) {
          vm.activate(id);
          commitSelection();
        },
        onToggleCompare(id) {
          if (vm.toggleCompare(id)) renderDialog();
        },
        onExport(id, label) {
          run(async () => {
            const data = await db.get(id);
            if (!data) throw Error("Saved music index is unavailable.");
            downloadBlob(await encodeSnapshot(data), "Music index " + label + ".json.gz");
            vm.setStatus("Exported " + label, "info");
            renderDialog();
          });
        },
        onRemove(id, label) {
          if (id === state.active.id) return;
          if (!vm.armRemove(id, label)) {
            renderDialog();
            // The list was rebuilt: keep the keyboard on the armed button.
            els.list.querySelector<HTMLElement>(".vm-remove-btn.armed")?.focus();
            return;
          }
          run(async () => {
            if ((await vm.remove(id)) && onCompare) {
              await applyComparison();
            }
            vm.setStatus("Removed " + label);
            renderDialog();
          });
        },
      },
    );
  }

  function openManager() {
    vm.open();
    renderDialog();
    if (!dialog.open) dialog.showModal();
    if (refreshVersions) run(async () => {
      state.versions = await refreshVersions();
      vm.open();
      renderDialog();
    });
  }

  // Disable actions while the selected file or installation is being processed.
  let busyDepth = 0;
  async function run(action: Action) {
    busyDepth++;
    dialog.inert = true;
    try {
      await action();
    } catch (e) {
      vm.setStatus(e instanceof Error ? e.message : String(e), "error");
      renderDialog();
    } finally {
      busyDepth = Math.max(0, busyDepth - 1);
      if (!busyDepth) dialog.inert = false;
    }
  }

  async function importFile(selectedFile?: File) {
    if (!selectedFile) return;
    await vm.importSnapshot(await readSnapshot(selectedFile));
    renderDialog();
  }

  async function applyComparison() {
    const { info, older } = await vm.loadComparison();
    $("#index-comparison").hidden = !older;
    $("#comparison-label").textContent = info
      ? "Compared with " + info.label
      : "";
    if (!older) $<HTMLInputElement>("#added-only").checked = false;
    onCompare?.(older ?? null);
  }

  function commitSelection() {
    return run(async () => {
      await prepareSelection?.(state.selectedId, state.compareId);
      const next = vm.commit(Boolean(onCompare));
      if (next === "none") return;
      if (next === "reopen") await openVersion(state.selectedId);
      if (next === "apply") await applyComparison();
      dialog.close();
    });
  }

  manage.hidden = false;
  manage.onclick = openManager;
  if (buildBadge) {
    buildBadge.classList.add("version-trigger");
    buildBadge.title = "Manage versions";
    buildBadge.tabIndex = 0;
    buildBadge.setAttribute("role", "button");
    buildBadge.onkeydown = event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        buildBadge.click();
      }
    };
    buildBadge.onclick = () => {
      if (!manage.disabled) openManager();
    };
  }

  $("#close-versions").onclick = () => dialog.close();
  $("#close-versions-x").onclick = () => dialog.close();
  $("#add-install").onclick = () => run(addInstall);
  $("#empty-add-install").onclick = () => run(addInstall);
  $("#import-index").onclick = () => file.click();
  $("#empty-import-index").onclick = () => file.click();
  $("#clear-compare").onclick = () => {
    vm.clearCompare();
    renderDialog();
  };
  $<HTMLButtonElement>("#open-version").onclick = commitSelection;

  file.onchange = () =>
    run(async () => {
      const selected = file.files?.[0];
      file.value = "";
      await importFile(selected);
    });

  let dragDepth = 0;
  dialog.addEventListener("dragenter", (event) => {
    if (!event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault();
    dragDepth++;
    dialog.classList.add("is-drop-target");
  });
  dialog.addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault();
  });
  dialog.addEventListener("dragleave", () => {
    if (dragDepth > 0) dragDepth--;
    if (!dragDepth) dialog.classList.remove("is-drop-target");
  });
  dialog.addEventListener("drop", (event) => {
    dragDepth = 0;
    dialog.classList.remove("is-drop-target");
    const dropped = event.dataTransfer?.files?.[0];
    if (!dropped) return;
    event.preventDefault();
    run(() => importFile(dropped));
  });
  dialog.addEventListener("close", () => {
    dragDepth = 0;
    dialog.classList.remove("is-drop-target");
  });

  return {
    openManager,
    setAudioAvailable(value: boolean) { audioAvailable = value; },
    async setupComparison(change: Compare) { onCompare = change; await applyComparison(); },
  };
}
