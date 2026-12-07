import { archiveIdentity, identityKey, parseSnapshot, snapshot } from "./index-snapshot.js";
import { versionStore } from "./version-store.js";
import { renderVersionManager, sortVersions } from "./version-manager-view.js";
import { download } from "./downloads.js";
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
  const bar = $("#index-progress");
  // Approximate seconds give slower stages more space on the bar.
  const weights = {
    prepare: 1,
    scan: 3,
    dump: 1,
    catalog: 0.5,
    desktop_media: 2,
    save: 0.5,
  };
  const stages = Object.keys(weights);
  bar.max = Object.values(weights).reduce((sum, weight) => sum + weight, 0);
  bar.value = 0;
  let stage = "prepare",
    base = 0,
    measured = null,
    started,
    previous,
    frame;
  function advance(step, done, total) {
    if (!Object.hasOwn(weights, step)) return;
    if (step !== stage) {
      base = stages
        .slice(0, stages.indexOf(step))
        .reduce((sum, key) => sum + weights[key], 0);
      stage = step;
      started = performance.now();
      measured = null;
    }
    if (total > 0) measured = done / total;
  }
  function animate(now) {
    const weight = weights[stage];
    const fraction =
      measured ?? 0.94 * (1 - Math.exp(-(now - started) / (weight * 1000)));
    const target = base + weight * fraction;
    const blend = 1 - Math.exp(-Math.max(0, now - previous) / 300);
    bar.value += Math.max(0, target - bar.value) * blend;
    previous = now;
    frame = requestAnimationFrame(animate);
  }
  const offProgress = api.progress(({ step, done, total }) => {
    if (!Object.hasOwn(steps, step)) return;
    advance(step, done, total);
    stageLabel.textContent = steps[step];
  });
  try {
    $("#index-heading").textContent = "Indexing " + source.channel + " music library";
    stageLabel.textContent = "Preparing index…";
    card.hidden = false;
    started = previous = performance.now();
    frame = requestAnimationFrame(animate);
    return snapshot(source, await api.index(source.key));
  } finally {
    offProgress();
    cancelAnimationFrame(frame);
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
  const activeKey = "sc-music-active-version";
  const comparisonKey = (id) => "sc-music-compare-" + id;
  let active = {};
  try {
    const parsed = JSON.parse(localStorage.getItem(activeKey) || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      active = parsed;
  } catch {}
  let versions = await db.versions(),
    installs = await db.installs();
  let current,
    onCompare,
    source;
  let selectedId = "",
    compareId = "",
    appliedCompareId = "",
    statusMessage = "",
    statusTone = "";

  function preference(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  const defaultBase = (id) => {
    if (!id) return "";
    const stored = preference(comparisonKey(id));
    if (stored !== null) return stored;
    return installs.find((item) => item.id === id && item.previous)?.previous ?? "";
  };

  function resolvedCompareFor(id) {
    const base = defaultBase(id);
    return versions.some((item) => item.id === base && item.id !== id) ? base : "";
  }

  function setDialogStatus(message, tone = "") {
    statusMessage = message;
    statusTone = tone;
  }

  function renderDialog() {
    renderVersionManager(
      els,
      {
        versions,
        installs,
        activeId: active.id || "",
        activeFolder: active.folder || "",
        audioAvailable: Boolean(source),
        selectedId,
        compareId,
        appliedCompareId,
        hasLibrary: Boolean(onCompare),
        statusMessage,
        statusTone,
      },
      {
        onSelect(id) {
          if (selectedId === id) return;
          selectedId = id;
          compareId = resolvedCompareFor(id);
          setDialogStatus("");
          renderDialog();
        },
        onActivate(id) {
          if (selectedId !== id) {
            selectedId = id;
            compareId = resolvedCompareFor(id);
          }
          commitSelection();
        },
        onToggleCompare(id) {
          if (id === selectedId) return;
          compareId = compareId === id ? "" : id;
          setDialogStatus("");
          renderDialog();
        },
        onExport(id, label) {
          run(async () => {
            const data = await db.get(id);
            if (!data) throw Error("Saved music index is unavailable.");
            const url = URL.createObjectURL(
              new Blob([JSON.stringify(data)], { type: "application/json" }),
            );
            download(url, "Music index " + label + ".json");
            setTimeout(() => URL.revokeObjectURL(url), 60000);
            setDialogStatus("Exported " + label, "info");
            renderDialog();
          });
        },
        onRemove(id, label) {
          if (id === active.id) return;
          run(async () => {
            await db.remove(id);
            localStorage.removeItem(comparisonKey(id));
            for (const item of versions) {
              if (preference(comparisonKey(item.id)) === id) {
                localStorage.removeItem(comparisonKey(item.id));
              }
            }
            versions = await db.versions();
            installs = await db.installs();
            if (compareId === id) compareId = "";
            if (selectedId === id) {
              const sorted = sortVersions(versions);
              selectedId =
                versions.some((v) => v.id === active.id)
                  ? active.id
                  : (sorted[0]?.id ?? "");
              compareId = resolvedCompareFor(selectedId);
            }
            if (appliedCompareId === id && onCompare) {
              await applyComparison();
            }
            setDialogStatus("Removed " + label);
            renderDialog();
          });
        },
      },
    );
  }

  function openManager() {
    const sorted = sortVersions(versions);
    selectedId = versions.some((item) => item.id === active.id)
      ? active.id
      : (sorted[0]?.id ?? "");
    compareId = resolvedCompareFor(selectedId);
    setDialogStatus("");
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
      setDialogStatus(e?.message ?? String(e), "error");
      renderDialog();
    } finally {
      busyDepth = Math.max(0, busyDepth - 1);
      if (!busyDepth) dialog.inert = false;
    }
  }

  async function importFile(selectedFile) {
    if (!selectedFile) return;
    const data = parseSnapshot(await selectedFile.text());
    const id = identityKey(data.archive);
    // A snapshot built from an install here stays; startup would re-index over an imported one.
    const local = installs.some((item) => item.id === id) && versions.find((item) => item.id === id);
    const info = local || (await db.save(data));
    versions = await db.versions();
    selectedId = info.id;
    compareId = resolvedCompareFor(info.id);
    setDialogStatus((local ? "Already indexed " : "Imported ") + info.label, "info");
    renderDialog();
  }

  function reopen(selection) {
    localStorage.setItem(activeKey, JSON.stringify(selection));
    location.reload();
  }

  function addInstall() {
    return run(async () => {
      const picked = await api.install(true);
      if (picked) reopen({ folder: picked.folder });
    });
  }

  async function applyComparison() {
    const id = resolvedCompareFor(active.id);
    const info = versions.find((item) => item.id === id && id !== active.id);
    const older = info ? await db.get(id) : null;
    appliedCompareId = older ? id : "";
    $("#index-comparison").hidden = !older;
    $("#comparison-label").textContent = info
      ? "Compared with " + info.label
      : "";
    if (!older) $("#added-only").checked = false;
    onCompare(older);
  }

  function commitSelection() {
    return run(async () => {
      if (!selectedId) return;
      localStorage.setItem(comparisonKey(selectedId), compareId);
      if (selectedId !== active.id || !onCompare) {
        return reopen({ id: selectedId });
      }
      if (compareId !== appliedCompareId) {
        await applyComparison();
      }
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
    compareId = "";
    setDialogStatus("");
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
    await api.mount(null);
    if (active.folder || !active.id)
      source = await api.install(active.folder || false).catch(() => null);
    if (!source) {
      const preferred = active.id ?? installs.find(item => item.folder === active.folder)?.id;
      const candidates = sortVersions(versions);
      const first = candidates.find(item => item.id === preferred);
      const ordered = first ? [first, ...candidates.filter(item => item !== first)] : candidates;
      for (const candidate of ordered) {
        current = await db.get(candidate.id);
        if (!current) continue;
        active = { id: candidate.id };
        for (const install of installs.filter(item => item.id === candidate.id)) {
          const found = await api.install(install.folder).catch(() => null);
          const identity = found && archiveIdentity(found.key);
          // A newer index layout still belongs to the same archive. Re-index
          // that install while retaining the old snapshot for comparisons.
          if (identity && identityKey({ ...identity, layout: current.archive.layout }) === candidate.id) {
            source = found;
            break;
          }
        }
        break;
      }
    }
    if (source) {
      const id = identityKey(archiveIdentity(source.key));
      const known = installs.find(item => item.folder === source.folder);
      current = await db.get(id);
      const mounted = current?.origin === "local" && await api.mount(source.key, current.catalog.entries);
      if (!mounted) {
        current = await indexInstall(api, source);
        if (!(await api.mount(source.key, current.catalog.entries)))
          throw Error("Could not verify the local recording index.");
      }
      if (!mounted || known?.id !== id) {
        await db.save(current, { id, folder: source.folder, previous: known?.id === id ? known.previous : known?.id });
        versions = await db.versions();
        installs = await db.installs();
      }
      active = { id, folder: source.folder };
    } else if (!current) {
      openManager();
      throw Error("Add an installation or import a music index to open the Library.");
    }
    try { localStorage.setItem(activeKey, JSON.stringify(active)); } catch {}
    return {
      ...current.catalog, channel: current.channel, audioAvailable: Boolean(source),
      async setupComparison(change) { onCompare = change; await applyComparison(); },
    };
  } finally {
    manage.disabled = false;
  }
}
