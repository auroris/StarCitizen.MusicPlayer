import { archiveIdentity, identityKey, parseSnapshot, snapshot } from "./index-snapshot.js";
import { download } from "./downloads.js";
import { $, button } from "./ui.js";

function openIndex() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("star-citizen-music", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("catalog");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function read(storeKey) {
  const db = await openIndex();
  try {
    return await new Promise((resolve, reject) => {
      const store = db.transaction("catalog").objectStore("catalog");
      const req = storeKey instanceof IDBKeyRange ? store.getAll(storeKey) : store.get(storeKey);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

async function write(rows) {
  const db = await openIndex();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("catalog", "readwrite");
      const store = tx.objectStore("catalog");
      for (const [key, value] of rows) store.put(value, key);
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function label(data) {
  return data.channel + " / " + (data.catalog.build ?? data.archive.build ?? data.archive.hash.slice(0, 8));
}

export async function desktopCatalog(status) {
  const api = window.desktopMusic;
  const choose = document.createElement("button");
  choose.textContent = "Choose install";
  document.querySelector("header").append(choose);
  choose.onclick = async () => {
    try {
      if (await api.install(true)) location.reload();
    } catch (e) {
      status("Select the folder that directly contains Data.p4k. " + e.message);
    }
  };
  const controls = $("#index-controls");
  controls.hidden = false;
  const file = document.createElement("input");
  file.type = "file";
  file.accept = ".json";
  let imported;
  controls.append(button("Import music index", () => file.click()));
  file.onchange = async () => {
    try {
      if (!file.files.length) return;
      const data = parseSnapshot(await file.files[0].text());
      const id = identityKey(data.archive);
      await write([[["import", id], data], [["label", id], { id, label: label(data) }]]);
      await imported?.(id);
      status("Imported " + label(data));
    } catch (e) {
      status("Import failed. " + e.message);
    } finally {
      file.value = "";
    }
  };
  let source;
  try {
    source = await api.install(false);
  } catch {
    throw Error("Choose the folder that directly contains Data.p4k.");
  }
  if (!source)
    throw Error("Choose the folder that directly contains Data.p4k.");
  choose.textContent = "Change install";
  choose.disabled = true;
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
    const cached = await read(source.folder);
    const identity = archiveIdentity(source.key);
    const id = identityKey(identity);
    let catalog = cached?.key === source.key ? cached.catalog : null;
    let previousBuild = cached?.previousBuild;
    if (!catalog) {
      const saved = await read(["import", id]);
      catalog = saved?.catalog;
      if (!catalog) {
        status("Building the " + source.channel + " music index…");
        document.querySelector("#status").before(bar);
        started = previous = performance.now();
        frame = requestAnimationFrame(animate);
        catalog = await api.index(source.key);
      }
      advance("save");
      status("Saving the index");
      const rows = [];
      if (cached && archiveIdentity(cached.key).layout === identity.layout) {
        const older = snapshot({ ...source, key: cached.key }, cached.catalog);
        previousBuild = { id: identityKey(older.archive), label: label(older) };
        rows.push([["previous", source.folder], older]);
      }
      rows.push([source.folder, { key: source.key, catalog, previousBuild }]);
      await write(rows);
      cancelAnimationFrame(frame);
      bar.value = bar.max;
    }
    await api.mount(source.key, catalog.entries);
    const current = snapshot(source, catalog);
    controls.append(button("Export music index", () => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(current)], { type: "application/json" }));
      download(url, "Music index " + label(current) + ".json");
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }));
    async function setupComparison(change) {
      const select = $("#compare-index"), only = $("#added-only");
      let generation = 0;
      async function compare() {
        const request = ++generation;
        const key = select.value === "previous" ? ["previous", source.folder] : ["import", select.value];
        const older = select.value ? await read(key) : null;
        if (request !== generation) return;
        only.disabled = !older;
        if (!older) only.checked = false;
        change(older);
      }
      async function refresh(preferred) {
        const imports = await read(IDBKeyRange.bound(["label"], ["label", []]));
        const options = [new Option("No comparison", "")];
        if (previousBuild) options.push(new Option(previousBuild.label + " (previous)", "previous"));
        for (const item of imports) {
          if (item.id !== id && item.id !== previousBuild?.id)
            options.push(new Option(item.label, item.id));
        }
        select.replaceChildren(...options);
        select.value = options.some(o => o.value === preferred) ? preferred : previousBuild ? "previous" : "";
        $("#index-comparison").hidden = options.length < 2;
        await compare();
      }
      select.onchange = () => compare().catch(e => status(e.message));
      imported = refresh;
      await refresh(previousBuild ? "previous" : "");
    }
    return { ...catalog, channel: source.channel, setupComparison };
  } finally {
    offProgress?.();
    cancelAnimationFrame(frame);
    bar.remove();
    choose.disabled = false;
  }
}
