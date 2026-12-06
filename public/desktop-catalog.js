import { archiveIdentity, identityKey, parseSnapshot, snapshot } from "./index-snapshot.js";
import { versionStore } from "./version-store.js";
import { download } from "./downloads.js";
import { $ } from "./ui.js";

async function indexInstall(api, source, status) {
  const steps = {
    dump: "Reading soundbanks",
    scan: "Finding music references",
    catalog: "Linking cues and layers",
    desktop_media: "Indexing recordings",
  };
  const bar = document.createElement("progress");
  bar.id = "index-progress";
  bar.setAttribute("aria-label", "Indexing music library");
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
    status(steps[step]);
  });
  try {
    status("Building the " + source.channel + " music index…");
    $(".header-right")?.prepend(bar);
    started = previous = performance.now();
    frame = requestAnimationFrame(animate);
    return snapshot(source, await api.index(source.key));
  } finally {
    offProgress();
    cancelAnimationFrame(frame);
    bar.remove();
  }
}

export async function desktopCatalog(status) {
  const api = window.desktopMusic;
  const db = await versionStore();
  const dialog = $("#version-manager"), version = $("#library-version"), compare = $("#compare-index");
  const note = $("#version-status"), manage = $("#manage-versions"), file = $("#index-file");
  const activeKey = "sc-music-active-version";
  const comparisonKey = id => "sc-music-compare-" + id;
  let active = JSON.parse(localStorage.getItem(activeKey) || "{}");
  let versions = await db.versions(), installs = await db.installs();
  let current, onCompare;
  const defaultBase = id => localStorage.getItem(comparisonKey(id)) ??
    installs.find(item => item.id === id && item.previous)?.previous ?? "";
  function populateComparison() {
    const choices = versions.filter(item => item.id !== version.value);
    compare.replaceChildren(new Option("No comparison", ""),
      ...choices.map(item => new Option(item.label, item.id)));
    const base = defaultBase(version.value);
    compare.value = choices.some(item => item.id === base) ? base : "";
    compare.disabled = !choices.length;
    $("#open-version").disabled = $("#export-index").disabled = !version.value;
  }
  function populate(id) {
    versions.sort((a, b) => b.label.localeCompare(a.label, undefined, { numeric: true }));
    version.replaceChildren(...versions.map(item => new Option(item.label, item.id)));
    if (versions.some(item => item.id === id)) version.value = id;
    populateComparison();
  }
  function openManager() {
    populate(active.id);
    note.textContent = versions.length ? "" : "Add an installation or import a music index.";
    dialog.showModal();
  }
  // Disable actions while the selected file or installation is being processed.
  async function run(action) {
    dialog.inert = true;
    try { await action(); }
    catch (e) { note.textContent = e.message; }
    finally { dialog.inert = false; }
  }
  manage.hidden = false;
  manage.onclick = openManager;
  version.onchange = populateComparison;
  $("#close-versions").onclick = () => dialog.close();
  $("#import-index").onclick = () => file.click();
  file.onchange = () => run(async () => {
    const selected = file.files[0];
    file.value = "";
    if (!selected) return;
    const info = await db.save(parseSnapshot(await selected.text()));
    versions = await db.versions();
    populate(info.id);
    note.textContent = "Imported " + info.label;
  });
  $("#export-index").onclick = () => run(async () => {
    const data = await db.get(version.value);
    const name = version.selectedOptions[0].textContent;
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
    download(url, "Music index " + name + ".json");
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });
  function reopen(selection) {
    localStorage.setItem(activeKey, JSON.stringify(selection));
    location.reload();
  }
  $("#add-install").onclick = () => run(async () => {
    const source = await api.install(true);
    if (source) reopen({ folder: source.folder });
  });
  async function applyComparison() {
    const id = defaultBase(active.id);
    const info = versions.find(item => item.id === id && id !== active.id);
    const older = info ? await db.get(id) : null;
    $("#index-comparison").hidden = !older;
    $("#comparison-label").textContent = info ? "Compared with " + info.label : "";
    if (!older) $("#added-only").checked = false;
    onCompare(older);
  }
  $("#open-version").onclick = () => run(async () => {
    localStorage.setItem(comparisonKey(version.value), compare.value);
    if (version.value !== active.id || !onCompare) return reopen({ id: version.value });
    await applyComparison();
    dialog.close();
  });

  let source;
  manage.disabled = true;
  try {
    await api.mount(null);
    if (active.id && !active.folder) {
      for (const install of installs.filter(item => item.id === active.id)) {
        const candidate = await api.install(install.folder).catch(() => null);
        if (candidate && identityKey(archiveIdentity(candidate.key)) === active.id) {
          source = candidate;
          break;
        }
      }
    } else {
      source = await api.install(active.folder || false).catch(() => null);
    }
    if (source) {
      const id = identityKey(archiveIdentity(source.key));
      const known = installs.find(item => item.folder === source.folder);
      current = await db.get(id);
      if (!current || known?.id !== id) {
        current ??= await indexInstall(api, source, status);
        await db.save(current, { id, folder: source.folder, previous: known?.id === id ? known.previous : known?.id });
        versions = await db.versions();
        installs = await db.installs();
      }
      await api.mount(source.key, current.catalog.entries);
      active = { id, folder: source.folder };
    } else {
      const id = active.id ?? installs.find(item => item.folder === active.folder)?.id ?? versions[0]?.id;
      if (id) current = await db.get(id);
      if (!current) {
        openManager();
        throw Error("Add an installation or import a music index to open the Library.");
      }
      active = { ...active, id };
    }
    localStorage.setItem(activeKey, JSON.stringify(active));
    return {
      ...current.catalog, channel: current.channel, audioAvailable: Boolean(source),
      async setupComparison(change) { onCompare = change; await applyComparison(); },
    };
  } finally {
    manage.disabled = false;
  }
}
