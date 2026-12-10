import { archiveTag, identityKey, storedSnapshotCues } from "./index-snapshot.ts";

import type { Snapshot } from "../../types/catalog.d.ts";

export type VersionInfo = ReturnType<typeof versionSummary> & { url?: string };
export type SavedIndex = Snapshot & { origin?: "local" | "import" };
export interface InstallRow {
  folder: string;
  id?: string;
  previous?: string;
  handle?: import("../../browser/web-hosts.ts").ArchiveFileHandle;
  checked?: number;
  published?: boolean;
  check?: { misses: number; lastMiss: { id: string; expected: string; found: string; at: string } };
}
export interface ActiveVersion { folder?: string; id?: string }
export type VersionStore = Awaited<ReturnType<typeof versionStore>>;

export function versionSummary(data: Snapshot) {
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

function openDatabase(idb: IDBFactory): Promise<IDBDatabase> {
  // A separate database leaves old indexes alone and starts v2 with empty stores.
  const request = idb.open("star-citizen-music-v2", 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore("snapshots");
    db.createObjectStore("versions", { keyPath: "id" });
    db.createObjectStore("installs", { keyPath: "folder" });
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
  function result<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  let connection: Promise<IDBDatabase> | null;
  function database() {
    return connection ??= openDatabase(idb).then(db => {
      db.onclose = () => { connection = null; };
      db.onversionchange = () => { db.close(); connection = null; };
      return db;
    }).catch(error => { connection = null; throw error; });
  }
  await database();
  async function fetch<T>(name: string, key?: string): Promise<T> {
    const store = (await database()).transaction(name).objectStore(name);
    return result(key === undefined ? store.getAll() : store.get(key));
  }
  return {
    versions: () => fetch<VersionInfo[]>("versions"),
    installs: () => fetch<InstallRow[]>("installs"),
    get: (id: string) => fetch<SavedIndex | undefined>("snapshots", id),
    async save(data: Snapshot, install?: InstallRow) {
      const info = versionSummary(data);
      const tx = (await database()).transaction(["snapshots", "versions", "installs"], "readwrite");
      tx.objectStore("snapshots").put({ ...data, origin: install ? "local" : "import" }, info.id);
      tx.objectStore("versions").put(info);
      if (install) tx.objectStore("installs").put(install);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
      return info;
    },
    // An install's row alone, as save() writes it: which index is its own,
    // and in the web player the file handle to reopen it with.
    async install(row: InstallRow) {
      const tx = (await database()).transaction("installs", "readwrite");
      tx.objectStore("installs").put(row);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    },
    async remove(id: string) {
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
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    },
  };
}
