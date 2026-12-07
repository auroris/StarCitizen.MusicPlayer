import { identityKey, snapshot, snapshotCues } from "./index-snapshot.js";

function summary(data) {
  const build = String(
    data.catalog.build ?? data.archive.build ?? data.archive.hash.slice(0, 8),
  );
  return {
    id: identityKey(data.archive),
    channel: data.channel,
    build,
    label: data.channel + " / " + build,
    cues: snapshotCues(data).length,
    recordings: Object.keys(data.catalog.media || {}).length,
  };
}

export async function versionStore() {
  const request = indexedDB.open("star-citizen-music", 2);
  request.onupgradeneeded = () => {
    const db = request.result;
    const snapshots = db.createObjectStore("snapshots");
    const versions = db.createObjectStore("versions", { keyPath: "id" });
    const installs = db.createObjectStore("installs", { keyPath: "folder" });
    if (!db.objectStoreNames.contains("catalog")) return;
    const cursor = request.transaction.objectStore("catalog").openCursor();
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) {
        db.deleteObjectStore("catalog");
        return;
      }
      // A throw here would abort the upgrade on every launch, so unreadable rows are dropped.
      try {
        let data;
        const install = typeof row.key === "string";
        if (install) {
          const channel = row.key.split(/[\\/]/).pop().toUpperCase();
          data = snapshot({ channel, key: row.value.key }, row.value.catalog);
        } else if (["import", "previous"].includes(row.key[0])) {
          data = row.value;
        }
        if (data?.archive?.layout === 5) {
          const info = summary(data);
          snapshots.put({ ...data, origin: install ? "local" : "import" }, info.id);
          versions.put(info);
          if (install)
            installs.put({ folder: row.key, id: info.id, previous: row.value.previousBuild?.id });
        }
      } catch (e) {
        console.warn("Skipped an unreadable saved index", e);
      }
      row.continue();
    };
  };
  function result(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  const db = await result(request);
  db.onversionchange = () => db.close();
  const store = name => db.transaction(name).objectStore(name);
  return {
    versions: () => result(store("versions").getAll()),
    installs: () => result(store("installs").getAll()),
    get: id => result(store("snapshots").get(id)),
    async save(data, install) {
      const info = summary(data);
      const tx = db.transaction(["snapshots", "versions", "installs"], "readwrite");
      tx.objectStore("snapshots").put({ ...data, origin: install ? "local" : "import" }, info.id);
      tx.objectStore("versions").put(info);
      if (install) tx.objectStore("installs").put(install);
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      return info;
    },
    async remove(id) {
      const tx = db.transaction(["snapshots", "versions", "installs"], "readwrite");
      tx.objectStore("snapshots").delete(id);
      tx.objectStore("versions").delete(id);
      const installStore = tx.objectStore("installs");
      const cursorReq = installStore.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        const row = cursor.value;
        if (row.id === id) cursor.delete();
        else if (row.previous === id) cursor.update({ ...row, previous: undefined });
        cursor.continue();
      };
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
    },
  };
}
