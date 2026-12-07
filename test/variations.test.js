import test from "node:test";
import assert from "node:assert/strict";
import { createMixStore } from "../public/variations.js";

// Just enough of IndexedDB for the saved-mixes store: one database, object
// stores keyed by keyPath, getAll/put/delete, transactions that complete on a
// later task. `outcome` picks what open() does: "success", "error" or "blocked".
function fakeIndexedDB() {
  const fake = { opens: 0, upgrades: 0, outcome: "success", stores: null, db: null };
  fake.open = (name, version) => {
    fake.opens++;
    fake.lastOpen = [name, version];
    const request = {};
    setTimeout(() => {
      if (fake.outcome === "error") {
        request.error = Error("open failed");
        return request.onerror();
      }
      if (fake.outcome === "blocked") return request.onblocked();
      if (!fake.stores) {
        fake.stores = {};
        request.result = fake.db = makeDb(fake);
        fake.upgrades++;
        request.onupgradeneeded();
      }
      request.result = fake.db;
      request.onsuccess();
    });
    return request;
  };
  return fake;
}

function makeDb(fake) {
  return {
    closed: false,
    close() {
      this.closed = true;
    },
    createObjectStore(name, { keyPath }) {
      fake.stores[name] = { keyPath, rows: new Map() };
    },
    transaction(name, mode = "readonly") {
      const store = fake.stores[name];
      const tx = { mode };
      const done = () => setTimeout(() => (tx.failed ? tx.onerror() : tx.oncomplete()));
      tx.objectStore = () => ({
        getAll() {
          const r = {};
          setTimeout(() => {
            r.result = [...store.rows.values()].map((v) => structuredClone(v));
            r.onsuccess();
          });
          return r;
        },
        put(value) {
          if (mode !== "readwrite") throw Error("read-only");
          if (fake.failWrites) {
            tx.failed = true;
            tx.error = Error("write failed");
          } else store.rows.set(value[store.keyPath], structuredClone(value));
          done();
        },
        delete(key) {
          if (mode !== "readwrite") throw Error("read-only");
          store.rows.delete(key);
          done();
        },
      });
      return tx;
    },
  };
}

const mix = (id, extra = {}) => ({
  id,
  cue: "c",
  name: id,
  tracks: ["t"],
  mix: { levels: {}, takes: {}, mutes: [], master: 0 },
  ...extra,
});

test("createMixStore stores, lists and deletes mixes in its own database", async () => {
  const idb = fakeIndexedDB();
  const store = createMixStore(idb);
  assert.deepEqual(await store.savedMixes(), []);
  assert.deepEqual(idb.lastOpen, ["sc-music-user-variations", 1]);
  assert.equal(idb.stores.mixes.keyPath, "id");
  await store.storeMix(mix("a"));
  await store.storeMix(mix("b"));
  await store.storeMix(mix("a", { name: "renamed" }));
  assert.deepEqual((await store.savedMixes()).map((r) => [r.id, r.name]), [["a", "renamed"], ["b", "b"]]);
  await store.deleteMix("a");
  assert.deepEqual((await store.savedMixes()).map((r) => r.id), ["b"]);
  assert.equal(idb.opens, 1, "the open database is reused");
  assert.equal(idb.upgrades, 1);
});

test("savedMixes drops records whose mix is malformed", async () => {
  const idb = fakeIndexedDB();
  const store = createMixStore(idb);
  const good = [
    mix("ok"),
    mix("bare", { mix: {} }),
    mix("no-tracks", { tracks: undefined }),
  ];
  const bad = [
    mix("no-mix", { mix: undefined }),
    mix("array-mix", { mix: [] }),
    mix("string-mix", { mix: "x" }),
    mix("array-levels", { mix: { levels: [] } }),
    mix("string-takes", { mix: { takes: "x" } }),
    mix("object-mutes", { mix: { mutes: {} } }),
    mix("object-tracks", { tracks: {} }),
  ];
  for (const r of [...good, ...bad]) await store.storeMix(r);
  assert.deepEqual(
    (await store.savedMixes()).map((r) => r.id).sort(),
    good.map((r) => r.id).sort(),
  );
});

test("a failed write rejects with the transaction's error", async () => {
  const idb = fakeIndexedDB();
  const store = createMixStore(idb);
  idb.failWrites = true;
  await assert.rejects(store.storeMix(mix("a")), /write failed/);
});

test("a failed or blocked open rejects and the next call opens again", async () => {
  const idb = fakeIndexedDB();
  const store = createMixStore(idb);
  idb.outcome = "error";
  await assert.rejects(store.savedMixes(), /open failed/);
  idb.outcome = "blocked";
  await assert.rejects(store.savedMixes(), /busy in another window/);
  idb.outcome = "success";
  assert.deepEqual(await store.savedMixes(), []);
  assert.equal(idb.opens, 3);
});

test("a version change closes the database and the next call reopens it", async () => {
  const idb = fakeIndexedDB();
  const store = createMixStore(idb);
  await store.savedMixes();
  const first = idb.db;
  first.onversionchange();
  assert.equal(first.closed, true);
  await store.savedMixes();
  assert.equal(idb.opens, 2);
});

test("separate stores keep separate connections", async () => {
  const a = fakeIndexedDB(), b = fakeIndexedDB();
  await createMixStore(a).storeMix(mix("x"));
  assert.deepEqual(await createMixStore(b).savedMixes(), []);
  assert.deepEqual((await createMixStore(a).savedMixes()).map((r) => r.id), ["x"]);
});

test("the default store uses the global indexedDB, looked up when first opened", async (t) => {
  const previous = globalThis.indexedDB;
  t.after(() => {
    globalThis.indexedDB = previous;
  });
  const { savedMixes, storeMix } = await import("../public/variations.js");
  const idb = fakeIndexedDB();
  globalThis.indexedDB = idb;
  await storeMix(mix("g"));
  assert.deepEqual((await savedMixes()).map((r) => r.id), ["g"]);
  assert.equal(idb.opens, 1);
});
