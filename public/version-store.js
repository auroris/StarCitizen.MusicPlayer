import { LAYOUTS, archiveTag, identityKey, snapshot, storedSnapshotCues } from "./index-snapshot.js";

export function versionSummary(data) {
  const build = String(
    data.catalog.build ?? data.archive.build ?? archiveTag(data.archive),
  );
  return {
    id: identityKey(data.archive),
    channel: data.channel,
    build,
    label: data.channel + " / " + build,
    cues: storedSnapshotCues(data).length,
    recordings: Object.keys(data.catalog.media || {}).length,
  };
}

function openDatabase(idb) {
  const request = idb.open("star-citizen-music", 2);
  request.onupgradeneeded = () => {
    const db = request.result;
    const store = (name, options) => db.objectStoreNames.contains(name) ? request.transaction.objectStore(name) : db.createObjectStore(name, options);
    const snapshots = store("snapshots");
    const versions = store("versions", { keyPath: "id" });
    const installs = store("installs", { keyPath: "folder" });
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
        if (LAYOUTS.includes(data?.archive?.layout)) {
          const info = versionSummary(data);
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
  return new Promise((resolve, reject) => {
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(Error("Close other player windows to upgrade the music index."));
    };
    request.onsuccess = () => blocked ? request.result.close() : resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// `idb` is an IndexedDB factory; tests pass a fake.
export async function versionStore(idb = globalThis.indexedDB) {
  function result(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  let connection;
  function database() {
    return connection ??= openDatabase(idb).then(db => {
      db.onversionchange = () => { db.close(); connection = null; };
      return db;
    }).catch(error => { connection = null; throw error; });
  }
  await database();
  async function fetch(name, key) {
    const store = (await database()).transaction(name).objectStore(name);
    return result(key === undefined ? store.getAll() : store.get(key));
  }
  return {
    versions: () => fetch("versions"),
    installs: () => fetch("installs"),
    get: id => fetch("snapshots", id),
    async save(data, install) {
      const info = versionSummary(data);
      const tx = (await database()).transaction(["snapshots", "versions", "installs"], "readwrite");
      tx.objectStore("snapshots").put({ ...data, origin: install ? "local" : "import" }, info.id);
      tx.objectStore("versions").put(info);
      if (install) tx.objectStore("installs").put(install);
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
      return info;
    },
    // An install's row alone, as save() writes it: which index is its own,
    // and in the web player the file handle to reopen it with.
    async install(row) {
      const tx = (await database()).transaction("installs", "readwrite");
      tx.objectStore("installs").put(row);
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    },
    async remove(id) {
      const tx = (await database()).transaction(["snapshots", "versions", "installs"], "readwrite");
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
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    },
  };
}
