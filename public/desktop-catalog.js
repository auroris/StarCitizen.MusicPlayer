function openIndex() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("star-citizen-music", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("catalog");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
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
  let db;
  try {
    db = await openIndex();
    const cached = await new Promise((resolve, reject) => {
      const req = db
        .transaction("catalog")
        .objectStore("catalog")
        .get(source.folder);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    let catalog = cached?.key === source.key ? cached.catalog : null;
    if (!catalog) {
      status("Building the " + source.channel + " music index…");
      document.querySelector("#status").before(bar);
      started = previous = performance.now();
      frame = requestAnimationFrame(animate);
      catalog = await api.index(source.key);
      advance("save");
      status("Saving the index");
      await new Promise((resolve, reject) => {
        const tx = db.transaction("catalog", "readwrite"),
          store = tx.objectStore("catalog");
        store.put({ key: source.key, catalog }, source.folder);
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      cancelAnimationFrame(frame);
      bar.value = bar.max;
    }
    await api.mount(source.key, catalog.entries);
    return { ...catalog, channel: source.channel };
  } finally {
    offProgress?.();
    cancelAnimationFrame(frame);
    bar.remove();
    db?.close();
    choose.disabled = false;
  }
}
