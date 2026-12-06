const db = new Promise((resolve, reject) => {
  const req = indexedDB.open("sc-music-user-variations", 1);
  req.onupgradeneeded = () =>
    req.result.createObjectStore("mixes", { keyPath: "id" });
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
export async function savedMixes() {
  const store = (await db).transaction("mixes").objectStore("mixes");
  return new Promise((resolve, reject) => {
    const r = store.getAll();
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
export const storeMix = (record) => write((store) => store.put(record));
export const deleteMix = (id) => write((store) => store.delete(id));
async function write(operation) {
  const tx = (await db).transaction("mixes", "readwrite");
  operation(tx.objectStore("mixes"));
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}
