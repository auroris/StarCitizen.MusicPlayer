import test from "node:test";
import assert from "node:assert/strict";
import { versionStore } from "../../../src/catalog/version-store.ts";
import { identityKey, snapshotCues } from "../../../src/catalog/index-snapshot.ts";

// An in-memory IndexedDB with just what versionStore uses. Requests succeed in
// microtasks; a transaction completes on the next macrotask, after them all.
function fakeIndexedDB({ failWrites = false } = {}) {
  const stores = new Map();
  const names = { contains: (name) => stores.has(name) };
  const respond = (req, run) => queueMicrotask(() => {
    req.result = run();
    req.onsuccess?.();
  });
  function objectStore(name, tx) {
    const { keyPath, rows } = stores.get(name);
    const write = (fn) => {
      if (tx?.mode !== "readwrite") throw Error("read-only transaction");
      fn();
    };
    return {
      get(key) { const req = {}; respond(req, () => rows.get(key)); return req; },
      getAll() { const req = {}; respond(req, () => [...rows.values()]); return req; },
      put(value, key) { write(() => rows.set(keyPath ? value[keyPath] : key, value)); },
      delete(key) { write(() => rows.delete(key)); },
      openCursor() {
        const req = {};
        const keys = [...rows.keys()];
        let i = 0;
        const step = () => respond(req, () => {
          if (i >= keys.length) return null;
          const key = keys[i++];
          return {
            key,
            value: rows.get(key),
            delete: () => write(() => rows.delete(key)),
            update: (value) => write(() => rows.set(keyPath ? value[keyPath] : key, value)),
            continue: step,
          };
        });
        step();
        return req;
      },
    };
  }
  const db = {
    objectStoreNames: names,
    createObjectStore(name, options) {
      stores.set(name, { keyPath: options?.keyPath, rows: new Map() });
      return objectStore(name, { mode: "readwrite" });
    },
    deleteObjectStore(name) { stores.delete(name); },
    transaction(list, mode = "readonly") {
      const tx = { mode };
      for (const name of [list].flat()) if (!stores.has(name)) throw Error("no store " + name);
      tx.objectStore = (name) => objectStore(name, tx);
      setTimeout(() => {
        if (failWrites && mode === "readwrite") {
          tx.error = Error("quota");
          tx.onabort?.();
        } else tx.oncomplete?.();
      });
      return tx;
    },
    close() {},
  };
  return {
    stores,
    rows: (name) => stores.get(name).rows,
    open() {
      const request = { result: db };
      request.transaction = { objectStore: (name) => objectStore(name, { mode: "readwrite" }) };
      setTimeout(() => {
        request.onupgradeneeded?.();
        setTimeout(() => request.onsuccess());
      });
      return request;
    },
  };
}

const index = (build, hashChar = "a", layout = 7) => ({
  format: "sc-music-index", version: 2, channel: "LIVE",
  archive: { layout, build: null, size: 1, hash: hashChar.repeat(64) },
  catalog: { version: 2, build, events: [], segments: [], objects: {}, media: { 1: {}, 2: {} } },
});
const idOf = (data) => identityKey(data.archive);

test("a fresh database gets empty snapshot, version and install stores", async () => {
  const fake = fakeIndexedDB();
  const db = await versionStore(fake);
  assert.deepEqual([...fake.stores.keys()], ["snapshots", "versions", "installs"]);
  assert.deepEqual(await db.versions(), []);
  assert.deepEqual(await db.installs(), []);
  assert.equal(await db.get("missing"), undefined);
});

test("save stores an import with its summary and no install", async () => {
  const fake = fakeIndexedDB();
  const db = await versionStore(fake);
  const data = index("4.1");
  const info = await db.save(data);
  assert.deepEqual(info, { id: idOf(data), channel: "LIVE", build: "4.1", label: "LIVE / 4.1", cues: snapshotCues(data).length, recordings: 2 });
  assert.deepEqual(await db.versions(), [info]);
  assert.deepEqual(await db.get(info.id), { ...data, origin: "import" });
  assert.deepEqual(await db.installs(), []);
});

test("save with an install stores a local snapshot and the install row", async () => {
  const fake = fakeIndexedDB();
  const db = await versionStore(fake);
  const data = index("4.1");
  const install = { id: idOf(data), folder: "D:\\SC\\LIVE", previous: "older" };
  const info = await db.save(data, install);
  assert.equal((await db.get(info.id)).origin, "local");
  assert.deepEqual(await db.installs(), [install]);
  // Saving again replaces rather than duplicates.
  await db.save(index("4.1"), { ...install, previous: undefined });
  assert.equal((await db.versions()).length, 1);
  assert.deepEqual(await db.installs(), [{ ...install, previous: undefined }]);
});

test("save falls back to the archive build, then the hash, for the label", async () => {
  const db = await versionStore(fakeIndexedDB());
  const withArchiveBuild = index(null, "b");
  withArchiveBuild.archive.build = 123;
  assert.equal((await db.save(withArchiveBuild)).label, "LIVE / 123");
  assert.equal((await db.save(index(null, "c"))).label, "LIVE / cccccccc");
});

test("save rejects when the transaction aborts", async () => {
  const db = await versionStore(fakeIndexedDB({ failWrites: true }));
  await assert.rejects(db.save(index("4.1")), /quota/);
});

test("remove deletes the version, its snapshot and installs, and clears previous links", async () => {
  const fake = fakeIndexedDB();
  const db = await versionStore(fake);
  const old = index("4.0", "a");
  const cur = index("4.1", "b");
  const other = index("5.0", "c");
  const oldId = idOf(old), curId = idOf(cur), otherId = idOf(other);
  await db.save(old, { id: oldId, folder: "D:\\Old" });
  await db.save(cur, { id: curId, folder: "D:\\LIVE", previous: oldId });
  await db.save(other, { id: otherId, folder: "D:\\PTU", previous: curId });
  await db.save(old, { id: oldId, folder: "E:\\Old copy", previous: otherId });

  await db.remove(oldId);
  assert.equal(await db.get(oldId), undefined);
  assert.deepEqual((await db.versions()).map((v) => v.id).sort(), [curId, otherId].sort());
  const installs = await db.installs();
  assert.deepEqual(installs.map((i) => i.folder).sort(), ["D:\\LIVE", "D:\\PTU"]);
  const live = installs.find((i) => i.folder === "D:\\LIVE");
  assert.deepEqual(live, { id: curId, folder: "D:\\LIVE", previous: undefined });
  assert.ok(Object.hasOwn(live, "previous"));
  assert.deepEqual(installs.find((i) => i.folder === "D:\\PTU"), { id: otherId, folder: "D:\\PTU", previous: curId });
  assert.ok(await db.get(curId));
});

test("remove of an unknown id changes nothing", async () => {
  const fake = fakeIndexedDB();
  const db = await versionStore(fake);
  const data = index("4.1");
  await db.save(data, { id: idOf(data), folder: "D:\\LIVE", previous: "x" });
  await db.remove("nope");
  assert.equal((await db.versions()).length, 1);
  assert.deepEqual(await db.installs(), [{ id: idOf(data), folder: "D:\\LIVE", previous: "x" }]);
});

test("versionStore still defaults to the global indexedDB", async (t) => {
  const fake = fakeIndexedDB();
  const previous = globalThis.indexedDB;
  globalThis.indexedDB = fake;
  t.after(() => { globalThis.indexedDB = previous; });
  const db = await versionStore();
  await db.save(index("4.1"));
  assert.equal(fake.rows("versions").size, 1);
});
