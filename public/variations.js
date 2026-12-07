// Saved mixes in IndexedDB. createMixStore takes an IndexedDB factory (the
// global one when omitted); the named exports use the global one.
export function createMixStore(idb) {
  let pending;
  function openDb() {
    return (pending ??= new Promise((resolve, reject) => {
      const req = (idb ?? indexedDB).open("sc-music-user-variations", 1);
      req.onupgradeneeded = () =>
        req.result.createObjectStore("mixes", { keyPath: "id" });
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          pending = null;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () =>
        reject(Error("Saved mixes database is busy in another window."));
    }).catch((error) => {
      pending = null;
      throw error;
    }));
  }

  async function savedMixes() {
    const store = (await openDb()).transaction("mixes").objectStore("mixes");
    return new Promise((resolve, reject) => {
      const r = store.getAll();
      r.onsuccess = () => resolve(r.result.filter(record => {
        const mix = record?.mix;
        return mix && typeof mix === "object" && !Array.isArray(mix) &&
          [mix.levels, mix.takes].every(v => v == null || typeof v === "object" && !Array.isArray(v)) &&
          (mix.mutes == null || Array.isArray(mix.mutes)) &&
          (record.tracks == null || Array.isArray(record.tracks));
      }));
      r.onerror = () => reject(r.error);
    });
  }

  async function write(operation) {
    const tx = (await openDb()).transaction("mixes", "readwrite");
    operation(tx.objectStore("mixes"));
    return new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  }

  return {
    savedMixes,
    storeMix: (record) => write((store) => store.put(record)),
    deleteMix: (id) => write((store) => store.delete(id)),
  };
}

export const { savedMixes, storeMix, deleteMix } = createMixStore();
