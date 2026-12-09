import test from "node:test";
import assert from "node:assert/strict";
import { checkDirectory, checkDue, distrustedIds } from "../browser/directory-check.js";
import { directoryCheck } from "../desktop/install-service.cjs";

const D1 = "1".repeat(64), D2 = "2".repeat(64);
const archive = { layout: 9, build: null, size: 5000, hash: "a".repeat(64) };
const id = JSON.stringify([9, null, 5000, "a".repeat(64)]);
const file = { size: 5000, lastModified: 111 };
// A version store that notes what is done to it.
function store() {
  const done = [];
  return {
    done,
    save: async (data, install) => done.push(["save", data.archive.directory, install]),
    install: async (row) => done.push(["install", row]),
    remove: async (key) => done.push(["remove", key]),
  };
}
function storage() {
  const items = new Map();
  return { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => items.set(k, v) };
}
const check = (data, { source = "saved", row = { folder: "browser", id, handle: "h" }, found = D1, db = store(), kept = storage() } = {}) =>
  checkDirectory({
    hashDirectory: async (f, bounds) => (assert.deepEqual(bounds, { start: 1, length: 2 }), found),
    bounds: async () => ({ start: 1, length: 2 }), file, data: { archive: data }, id, source, db, row, storage: kept,
  }).then((answer) => ({ ...answer, db, kept }));

test("an index built here is given its directory's hash, and one that has it is checked", async () => {
  const kept = await check(archive);
  assert.equal(kept.result, "kept");
  assert.deepEqual(kept.db.done, [["save", D1, { folder: "browser", id, handle: "h", checked: 111 }]]);
  const checked = await check({ ...archive, directory: D1 });
  assert.equal(checked.result, "checked");
  assert.deepEqual(checked.db.done, [["install", { folder: "browser", id, handle: "h", checked: 111 }]]);
  assert.equal(typeof checked.ms, "number");
});

test("an index whose directory is another is counted, removed, and a published one distrusted", async () => {
  const miss = await check({ ...archive, directory: D2 }, { source: "published", row: { folder: "browser", id, handle: "h", check: { misses: 1 } } });
  assert.equal(miss.result, "miss");
  assert.deepEqual(miss.db.done[0], ["remove", id]);
  const [, row] = miss.db.done[1];
  assert.equal(row.id, undefined, "no index is the install's now");
  assert.equal(row.handle, "h");
  assert.equal(row.check.misses, 2);
  assert.deepEqual([row.check.lastMiss.id, row.check.lastMiss.expected, row.check.lastMiss.found], [id, D2, D1]);
  assert.deepEqual([...distrustedIds(miss.kept)], [id]);
  // One saved here is not marked: only published ones are.
  const local = await check({ ...archive, directory: D2 });
  assert.deepEqual([...distrustedIds(local.kept)], []);
  assert.deepEqual([...distrustedIds(undefined)], []);
});

test("a check is due once for each index, and again when the file is modified", () => {
  assert.equal(checkDue(undefined, id, file), true);
  assert.equal(checkDue({ id, checked: 111 }, id, file), false);
  assert.equal(checkDue({ id, checked: 110 }, id, file), true);
  assert.equal(checkDue({ id: "other", checked: 111 }, id, file), true);
});

test("the desktop app keeps a directory's hash, checks it when the archive is modified, and forgets an index that differs", async () => {
  let stored = null, forgotten = 0, hashed = 0, found = D1;
  const mismatches = [];
  const verify = directoryCheck({
    localEntries: () => ({
      directory: async () => stored,
      recordDirectory: async (value) => (stored = value),
      forget: async () => (forgotten++, (stored = null)),
    }),
    directoryHash: async () => (hashed++, found),
    onMismatch: (miss) => mismatches.push(miss),
  });
  const install = { key: "k", archive: "Data.p4k", size: 5000, mtime: 1 };
  assert.equal(await verify(install), "kept");
  assert.deepEqual(stored, { hash: D1, mtime: 1 });
  assert.equal(await verify(install), "checked");
  assert.equal(hashed, 1, "not hashed again while unmodified");
  assert.equal(await verify({ ...install, mtime: 2 }), "checked");
  assert.deepEqual([hashed, stored], [2, { hash: D1, mtime: 2 }]);
  found = D2;
  assert.equal(await verify({ ...install, mtime: 3 }), "miss");
  assert.deepEqual([forgotten, mismatches], [1, [{ key: "k", expected: D1, found: D2 }]]);
});
