import test from "node:test";
import assert from "node:assert/strict";
import { checkDue, checkMusic, distrustedIds } from "../../../browser/music-check.ts";
import { musicCheck } from "../../../desktop/install-service.ts";
import { HEAD_BYTES, musicFingerprint } from "../../../extractor/music-fingerprint.ts";
import { createHash } from "node:crypto";

const D1 = "1".repeat(64), D2 = "2".repeat(64);
const archive = { layout: 10, build: null, size: 5000, files: 3, directorySize: 40 };
const id = JSON.stringify([10, null, 5000, 3, 40]);
const entries = { "audio/1.wav": { offset: 10, size: 4, packed: 4, method: 0, encrypted: false } };
const file = { size: 5000, lastModified: 111 };
// A version store that notes what is done to it.
function store() {
  const done = [];
  return {
    done,
    save: async (data, install) => done.push(["save", data.archive.music, install]),
    install: async (row) => done.push(["install", row]),
    remove: async (key) => done.push(["remove", key]),
  };
}
function storage() {
  const items = new Map();
  return { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => items.set(k, v) };
}
const check = (data, { source = "saved", row = { folder: "browser", id, handle: "h" }, found = D1, db = store(), kept = storage() } = {}) =>
  checkMusic({
    fingerprint: async (f, given) => (assert.equal(f, file), assert.equal(given, entries), found),
    file, data: { archive: data, catalog: { entries } }, id, source, db, row, storage: kept,
  }).then((answer) => ({ ...answer, db, kept }));

test("an index built here is given its music's fingerprint, and one that has it is checked", async () => {
  const kept = await check(archive);
  assert.equal(kept.result, "kept");
  assert.deepEqual(kept.db.done, [["save", D1, { folder: "browser", id, handle: "h", checked: 111 }]]);
  const checked = await check({ ...archive, music: D1 });
  assert.equal(checked.result, "checked");
  assert.deepEqual(checked.db.done, [["install", { folder: "browser", id, handle: "h", checked: 111 }]]);
  assert.equal(typeof checked.ms, "number");
});

test("an index whose music is not there is counted, removed, and a published one distrusted", async () => {
  const miss = await check({ ...archive, music: D2 }, { source: "published", row: { folder: "browser", id, handle: "h", check: { misses: 1 } } });
  assert.equal(miss.result, "miss");
  assert.deepEqual(miss.db.done[0], ["remove", id]);
  const [, row] = miss.db.done[1];
  assert.equal(row.id, undefined, "no index is the install's now");
  assert.equal(row.handle, "h");
  assert.equal(row.check.misses, 2);
  assert.deepEqual([row.check.lastMiss.id, row.check.lastMiss.expected, row.check.lastMiss.found], [id, D2, D1]);
  assert.deepEqual([...distrustedIds(miss.kept)], [id]);
  const reopened = await check({ ...archive, music: D2 }, { row: { id, published: true } });
  assert.deepEqual([...distrustedIds(reopened.kept)], [id]);
  // One saved here is not marked: only published ones are.
  const local = await check({ ...archive, music: D2 });
  assert.deepEqual([...distrustedIds(local.kept)], []);
  assert.deepEqual([...distrustedIds(undefined)], []);
});

test("a check is due once for each index, and again when the file is modified", () => {
  assert.equal(checkDue(undefined, id, file), true);
  assert.equal(checkDue({ id, checked: 111 }, id, file), false);
  assert.equal(checkDue({ id, checked: 110 }, id, file), true);
  assert.equal(checkDue({ id: "other", checked: 111 }, id, file), true);
});

test("the desktop app keeps the music's fingerprint, checks it when the archive is modified, and forgets an index that differs", async () => {
  let stored = null, forgotten = 0, hashed = 0, found = D1;
  const mismatches = [];
  const verify = musicCheck({
    localEntries: () => ({
      music: async () => stored,
      recordMusic: async (value) => (stored = value),
      forget: async () => (forgotten++, (stored = null)),
    }),
    fingerprint: async (archive, given) => (assert.equal(given, entries), hashed++, found),
    onMismatch: (miss) => mismatches.push(miss),
  });
  const install = { key: "k", archive: "Data.p4k", size: 5000, mtime: 1, entries };
  assert.equal(await verify(install), "kept");
  assert.deepEqual(stored, { music: D1, mtime: 1 });
  assert.equal(await verify(install), "checked");
  assert.equal(hashed, 1, "not hashed again while unmodified");
  assert.equal(await verify({ ...install, mtime: 2 }), "checked");
  assert.deepEqual([hashed, stored], [2, { music: D1, mtime: 2 }]);
  found = D2;
  assert.equal(await verify({ ...install, mtime: 3 }), "miss");
  assert.deepEqual([forgotten, mismatches], [1, [{ key: "k", expected: D1, found: D2 }]]);
});

test("the music's fingerprint holds for any copy with the music in place, and not for one without", async () => {
  const sha = (data) => createHash("sha256").update(data).digest();
  const bytes = Buffer.alloc(4096, 7);
  bytes.write("RIFF....WAVEfmt ", 100, "latin1");
  bytes.write("RIFF....WAVEdata", 2000, "latin1");
  const music = {
    "audio/1.wav": { offset: 100, size: 600, packed: 600, method: 0, encrypted: false },
    "audio/2.wav": { offset: 1900, size: 1000, packed: 1000, method: 0, encrypted: false, start: 100, length: 50 },
    "audio/3.wav": { offset: 1900, size: 1000, packed: 1000, method: 0, encrypted: false, start: 100, length: 50 },
  };
  const reads = [];
  const of = (data, entries = music) =>
    musicFingerprint(entries, (offset, length) => (reads.push([offset, length]), data.subarray(offset, offset + length)), sha);
  const fingerprint = await of(bytes);
  assert.match(fingerprint, /^[a-f0-9]{64}$/);
  assert.deepEqual(reads, [[100, HEAD_BYTES], [2000, 50]], "each place read once, in order, no more than the head");
  // Whatever else differs: other files, the directory moved.
  const copy = Buffer.from(bytes);
  copy.fill(1, 3000);
  copy.fill(2, 0, 100);
  assert.equal(await of(copy), fingerprint);
  // Async reads and another order of entries give the same.
  const backwards = Object.fromEntries(Object.entries(music).reverse());
  assert.equal(await musicFingerprint(backwards, async (o, n) => bytes.subarray(o, o + n), async (d) => sha(d)), fingerprint);
  // Another build: a recording changed, or lying elsewhere.
  const changed = Buffer.from(bytes);
  changed[150] ^= 1;
  assert.notEqual(await of(changed), fingerprint);
  const moved = { ...music, "audio/1.wav": { ...music["audio/1.wav"], offset: 101 } };
  assert.notEqual(await of(bytes, moved), fingerprint);
  await assert.rejects(of(bytes.subarray(0, 2020)), /Incomplete archive read/);
});

test("packed bank fingerprints sample within the stored bank", async () => {
  const entry = { offset: 100, size: 1000, packed: 80, start: 500, length: 200 };
  for (const format of [{ method: 100 }, { method: 0, encrypted: true }]) {
    await musicFingerprint({ recording: { ...entry, ...format } }, (at, length) => {
      assert.deepEqual([at, length], [100, 80]);
      return new Uint8Array(length);
    }, data => createHash("sha256").update(data).digest());
  }
});
