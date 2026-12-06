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
      status(
        "Choose StarCitizen or a LIVE or PTU folder containing Data.p4k. " +
          e.message,
      );
    }
  };
  let source;
  try {
    source = await api.install(false);
  } catch {
    throw Error(
      "Choose your StarCitizen, LIVE or PTU folder to open its music library.",
    );
  }
  choose.disabled = true;
  const steps = {
    unpack: "Reading music definitions",
    xmlconv: "Reading game audio controls",
    dump: "Reading soundbanks",
    scan: "Finding music references",
    extra: "Reading additional soundbanks",
    catalog: "Linking cues and layers",
    desktop_media: "Indexing recordings",
    finalize: "Resolving triggers",
    manifest: "Saving the library",
  };
  api.progress((step) =>
    status(source.channel + " · " + (steps[step] || step)),
  );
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
      catalog = await api.index(source.key);
      await new Promise((resolve, reject) => {
        const tx = db.transaction("catalog", "readwrite"),
          store = tx.objectStore("catalog");
        store.put({ key: source.key, catalog }, source.folder);
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
    }
    await api.mount(source.key, catalog.entries);
    return { ...catalog, channel: source.channel };
  } finally {
    db?.close();
    choose.disabled = false;
  }
}
