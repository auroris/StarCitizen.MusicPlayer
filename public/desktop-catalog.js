import { encodeSnapshot, readSnapshot, snapshot } from "./index-snapshot.js";
import { versionStore } from "./version-store.js";
import { renderVersionManager } from "./version-manager-view.js";
import { storedActive, versionManagerState } from "./version-manager-state.js";
import { resolveStartup } from "./desktop-startup.js";
import { indexProgress } from "./index-progress.js";
import { downloadBlob } from "./downloads.js";
import { prefs } from "./prefs.js";
import { $ } from "./ui.js";

async function indexInstall(api, source) {
  const steps = {
    dump: "Reading soundbanks",
    scan: "Finding music references",
    catalog: "Linking cues and layers",
    desktop_media: "Indexing recordings",
  };
  const card = $("#index-card");
  const stageLabel = $("#index-stage");
  const progress = indexProgress($("#index-progress"));
  const offProgress = api.progress(({ step, done, total }) => {
    if (!Object.hasOwn(steps, step)) return;
    progress.advance(step, done, total);
    stageLabel.textContent = steps[step];
  });
  try {
    $("#index-heading").textContent = "Indexing " + source.channel + " music library";
    stageLabel.textContent = "Preparing index…";
    card.hidden = false;
    progress.start();
    return snapshot(source, await api.index(source.key));
  } finally {
    offProgress();
    progress.stop();
    card.hidden = true;
  }
}

export async function desktopCatalog() {
  const api = window.desktopMusic;
  const db = await versionStore();
  const dialog = $("#version-manager");
  const manage = $("#manage-versions");
  const buildBadge = $("#build");
  const file = $("#index-file");
  const els = {
    count: $("#version-count"),
    populated: $("#vm-populated"),
    empty: $("#vm-empty"),
    list: $("#version-list"),
    compareSummary: $("#vm-compare-summary"),
    clearCompare: $("#clear-compare"),
    openBtn: $("#open-version"),
    status: $("#version-status"),
  };
  const store = prefs();
  const vm = versionManagerState({
    db,
    prefs: store,
    active: storedActive(store),
    versions: await db.versions(),
    installs: await db.installs(),
  });
  const state = vm.state;
  let onCompare,
    source;

  function renderDialog() {
    renderVersionManager(
      els,
      {
        versions: state.versions,
        installs: state.installs,
        activeId: state.active.id || "",
        activeFolder: state.active.folder || "",
        audioAvailable: Boolean(source),
        selectedId: state.selectedId,
        compareId: state.compareId,
        appliedCompareId: state.appliedCompareId,
        hasLibrary: Boolean(onCompare),
        statusMessage: state.statusMessage,
        statusTone: state.statusTone,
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
  }

  // Disable actions while the selected file or installation is being processed.
  let busyDepth = 0;
  async function run(action) {
    busyDepth++;
    dialog.inert = true;
    try {
      await action();
    } catch (e) {
      vm.setStatus(e?.message ?? String(e), "error");
      renderDialog();
    } finally {
      busyDepth = Math.max(0, busyDepth - 1);
      if (!busyDepth) dialog.inert = false;
    }
  }

  async function importFile(selectedFile) {
    if (!selectedFile) return;
    await vm.importSnapshot(await readSnapshot(selectedFile));
    renderDialog();
  }

  function reopen(selection) {
    vm.rememberActive(selection);
    location.reload();
  }

  function addInstall() {
    return run(async () => {
      const picked = await api.install(true);
      if (picked) reopen({ folder: picked.folder });
    });
  }

  async function applyComparison() {
    const { info, older } = await vm.loadComparison();
    $("#index-comparison").hidden = !older;
    $("#comparison-label").textContent = info
      ? "Compared with " + info.label
      : "";
    if (!older) $("#added-only").checked = false;
    onCompare(older);
  }

  function commitSelection() {
    return run(async () => {
      const next = vm.commit(Boolean(onCompare));
      if (next === "none") return;
      if (next === "reopen") return reopen({ id: state.selectedId });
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
  $("#add-install").onclick = addInstall;
  $("#empty-add-install").onclick = addInstall;
  $("#import-index").onclick = () => file.click();
  $("#empty-import-index").onclick = () => file.click();
  $("#clear-compare").onclick = () => {
    vm.clearCompare();
    renderDialog();
  };
  $("#open-version").onclick = commitSelection;

  file.onchange = () =>
    run(async () => {
      const selected = file.files[0];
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

  manage.disabled = true;
  try {
    const result = await resolveStartup({
      api,
      db,
      active: state.active,
      versions: state.versions,
      installs: state.installs,
      index: (chosen) => indexInstall(api, chosen),
      onChoose(choice) {
        state.active = choice.active;
        source = choice.source;
      },
    });
    const { current } = result;
    if (result.missing) {
      openManager();
      throw Error("Add an installation or import a music index to open the Library.");
    }
    state.active = result.active;
    state.versions = result.versions;
    state.installs = result.installs;
    vm.rememberActive();
    return {
      ...current.catalog, channel: current.channel, audioAvailable: Boolean(source),
      async setupComparison(change) { onCompare = change; await applyComparison(); },
    };
  } finally {
    manage.disabled = false;
  }
}
