import test from "node:test";
import assert from "node:assert/strict";
import { archiveIndex, indexNeeded } from "../browser/archive-index.js";
import { publishedList, publishedSnapshot } from "../browser/published.js";
import { identityKey, identityOf, sameArchive } from "../public/index-snapshot.js";

const HASH = "a".repeat(64);
// What the worker says of the picked Data.p4k: the web player knows no build.
const archive = { layout: 8, build: null, size: 5000, hash: HASH };
// The same archive as the desktop app files it, and as a published index names it.
const named = { ...archive, build: "guid-1" };
const entries = { "audio/1.wav": { offset: 10, packed: 4, size: 4, method: 0, encrypted: false } };
const index = (identity, channel = "LIVE", build = "4.2.0") => ({
  format: "sc-music-index", version: 1, channel, archive: identity,
  catalog: { build, events: [], objects: {}, segments: [], media: {}, entries, gameSync: {} },
});
const row = (identity, extra = {}) => ({
  id: identityKey(identity), channel: "LIVE", build: "4.2.0", label: "LIVE / 4.2.0", url: "/snapshots/live.json.gz", ...extra,
});

// A worker that mounts what it is given, adopts by `adopts` and builds `built`.
function worker({ adopts = true, built = { build: null, entries } } = {}) {
  const calls = [];
  return {
    calls,
    async call(method, value) {
      calls.push(method);
      if (method === "adopt") return adopts;
      if (method === "index") return built;
      assert.equal(method, "mount");
      assert.equal(value, entries);
    },
  };
}
// A version store holding `rows` ([[identity, snapshot with origin]]).
const store = (rows) => ({
  versions: async () => rows.map(([identity]) => ({ id: identityKey(identity) })),
  get: async (id) => rows.find(([identity]) => identityKey(identity) === id)?.[1],
});
const never = () => assert.fail("not asked for");

test("an index saved here for the archive is mounted as it is", async () => {
  const saved = { ...index(archive, "Data.p4k", null), origin: "local" };
  const client = worker();
  const opened = await archiveIndex({
    archive, client, db: store([[archive, saved]]), cachedId: identityKey(archive), published: never, download: never,
  });
  assert.deepEqual(opened, { data: saved, source: "saved", save: false });
  assert.deepEqual(client.calls, ["mount"]);
  // Another archive was this browser's last: the store is told of this one.
  const other = await archiveIndex({
    archive, client: worker(), db: store([[archive, saved]]), cachedId: "other", published: never, download: never,
  });
  assert.equal(other.save, true);
});

test("the saved index may be filed under a build: size and hash are what make it the archive's", async () => {
  const hashOnly = { ...index(archive, "Data.p4k", null), origin: "local" },
    withBuild = { ...index(named), origin: "local" };
  const db = store([[archive, hashOnly], [named, withBuild], [{ ...named, size: 1 }, { ...index(named), origin: "local" }]]);
  const opened = await archiveIndex({ archive, client: worker(), db, published: never, download: never });
  assert.equal(opened.data, withBuild, "the named one first");
  assert.equal(identityKey(opened.data.archive), identityKey(named));
});

test("a published index of the same archive is downloaded and adopted instead of building one", async () => {
  const snapshot = index(named), stages = [];
  const client = worker();
  const opened = await archiveIndex({
    archive, client, db: store([]),
    published: async () => [row({ ...named, hash: "b".repeat(64) }), row({ ...named, size: 1 }), row(named)],
    download: async (asked) => (assert.equal(asked.id, identityKey(named)), snapshot),
    onStage: (stage, asked) => stages.push([stage, asked?.label]),
  });
  assert.deepEqual(opened, { data: snapshot, source: "published", save: true });
  assert.deepEqual(client.calls, ["adopt"]);
  assert.deepEqual(stages, [["published", "LIVE / 4.2.0"]]);
  // It is filed as the desktop app files the same archive.
  assert.equal(identityKey(opened.data.archive), identityKey(named));
});

test("an imported index is not trusted with the archive: a published one is, once the worker has looked", async () => {
  const imported = { ...index(named), origin: "import" };
  const client = worker();
  const opened = await archiveIndex({
    archive, client, db: store([[named, imported]]), published: async () => [row(named)], download: async () => index(named),
  });
  assert.equal(opened.source, "published");
  assert.deepEqual(client.calls, ["adopt"]);
  // Offsets that do not hold here: the archive is indexed after all. What was
  // published still says which build it is, so the index is filed as the
  // desktop app would file it.
  const refused = worker({ adopts: false });
  const built = await archiveIndex({
    archive, client: refused, db: store([]), published: async () => [row(named)], download: async () => index(named),
  });
  assert.equal(built.source, "built");
  assert.deepEqual(refused.calls, ["adopt", "index"]);
  assert.deepEqual([built.data.archive, built.data.channel, built.data.catalog.build], [named, "LIVE", "4.2.0"]);
  assert.deepEqual(built.data.catalog.entries, entries);
});

test("with nothing saved or published the archive is indexed, without storage and offline too", async () => {
  const stages = [];
  for (const published of [async () => [], async () => { throw Error("offline"); }, async () => ({ not: "a list" }),
    async () => [row({ ...named, hash: "c".repeat(64) }), { id: "not an id" }, null, {}]]) {
    const client = worker();
    const opened = await archiveIndex({ archive, client, published, download: never, onStage: (stage) => stages.push(stage) });
    assert.deepEqual(opened, {
      data: { format: "sc-music-index", version: 1, channel: "Data.p4k", archive, catalog: { build: null, entries } },
      source: "built", save: true,
    });
    assert.deepEqual(client.calls, ["index"]);
  }
  assert.deepEqual(stages, ["index", "index", "index", "index"]);
});

test("a published index that cannot be had does not stop the next one, nor the build", async () => {
  // Two rows for the archive: the first download fails, the second is adopted.
  const second = { ...named, build: "guid-2" };
  const asked = [];
  const opened = await archiveIndex({
    archive, client: worker(),
    published: async () => [row(named), row(second, { url: "/snapshots/second.json.gz" })],
    async download(listed) {
      asked.push(listed.url);
      if (listed.id === identityKey(named)) throw Error("404");
      return index(second);
    },
  });
  assert.deepEqual(asked, ["/snapshots/live.json.gz", "/snapshots/second.json.gz"]);
  assert.deepEqual([opened.source, opened.data.archive], ["published", second]);
  // None can be had: the index is built, and named by what was listed.
  const client = worker();
  const failed = await archiveIndex({
    archive, client, published: async () => [row(named)], download: async () => { throw Error("timed out"); },
  });
  assert.deepEqual(client.calls, ["index"]);
  assert.deepEqual([failed.source, failed.data.archive, failed.data.channel], ["built", named, "LIVE"]);
});

test("a published index of an older layout is not used, but still names the archive", async () => {
  const older = { ...named, layout: 7 };
  const client = worker();
  const opened = await archiveIndex({
    archive, client, db: store([[older, { ...index(older), origin: "local" }]]),
    published: async () => [row(older, { channel: "PTU", build: "5.0.1", label: "PTU / 5.0.1" })], download: never,
  });
  assert.equal(opened.source, "built");
  assert.deepEqual(client.calls, ["index"]);
  assert.deepEqual(opened.data.archive, named);
  assert.equal(opened.data.channel, "PTU");
  assert.equal(opened.data.catalog.build, "5.0.1");
  // One published without a build names nothing.
  const anonymous = await archiveIndex({
    archive, client: worker(), published: async () => [row({ ...archive, layout: 7 })], download: never,
  });
  assert.deepEqual([anonymous.data.archive, anonymous.data.channel], [archive, "Data.p4k"]);
});

test("identities are told apart by archive, not by the build they were filed under", () => {
  assert.deepEqual(identityOf(identityKey(named)), named);
  assert.equal(sameArchive(archive, named), true);
  assert.equal(sameArchive(archive, { ...named, size: 5001 }), false);
  assert.equal(sameArchive(archive, { ...named, hash: "b".repeat(64) }), false);
  for (const id of ["", "live41", "{}", "[8,null,\"x\",\"y\"]", "[8,null,5]", "null", undefined])
    assert.equal(identityOf(id), null, String(id));
});

test("the published list and its indexes are fetched from the site and checked", async () => {
  const good = { id: identityKey(named), label: "LIVE / 4.2.0", url: "/snapshots/live.json" };
  const asked = [];
  const fetch = async (url, options) => {
    asked.push([url, options.signal]);
    if (url === "/snapshot-list.json") return { ok: true, json: async () => [good] };
    if (url === good.url) return { ok: true, blob: async () => new Blob([JSON.stringify(index(named))]) };
    return { ok: false };
  };
  const signal = AbortSignal.timeout(1000);
  assert.deepEqual(await publishedList({ fetch, signal }), [good]);
  assert.deepEqual((await publishedSnapshot(good, { fetch, signal })).archive, named);
  assert.deepEqual(asked, [["/snapshot-list.json", signal], [good.url, signal]]);
  // A file that is another archive's index, or missing, is refused.
  await assert.rejects(publishedSnapshot({ ...good, id: identityKey(archive) }, { fetch }), /does not match LIVE \/ 4\.2\.0/);
  await assert.rejects(publishedSnapshot({ ...good, url: "/gone" }, { fetch }), /Could not download LIVE \/ 4\.2\.0/);
  await assert.rejects(publishedList({ fetch: async () => ({ ok: false }) }), /Could not load the published snapshot list/);
});

test("an index is needed at once only when nothing saved or published has the archive's size", async () => {
  const sized = (size) => ({ ...archive, size, hash: "c".repeat(64) });
  const published = (rows) => async () => rows;
  // Nothing anywhere, or nothing of that size.
  assert.equal(await indexNeeded(5000, { db: store([]), published: published([]) }), true);
  assert.equal(await indexNeeded(5000, { db: undefined, published: published([row(sized(1))]) }), true);
  assert.equal(await indexNeeded(5000, { db: store([[sized(7), {}]]), published: published([row(sized(1)), null, {}]) }), true);
  // A list that cannot be had counts as empty, as archiveIndex takes it.
  assert.equal(await indexNeeded(5000, { db: store([]), published: async () => { throw Error("offline"); } }), true);
  assert.equal(await indexNeeded(5000, { db: store([]), published: async () => "not a list" }), true);
  // Anything of that size, whatever its hash, layout or build, means "maybe".
  assert.equal(await indexNeeded(5000, { db: store([[sized(5000), {}]]), published: published([]) }), false);
  assert.equal(await indexNeeded(5000, { db: store([]), published: published([row({ ...named, layout: 6, hash: "d".repeat(64) })]) }), false);
  // A store that fails says "maybe" too.
  assert.equal(await indexNeeded(5000, { db: { versions: async () => { throw Error("blocked"); } }, published: published([]) }), false);
});

test("an index asked for early is the one answered with, as one built after the hash would be", async () => {
  const catalog = { build: null, entries };
  const client = worker();
  const early = await archiveIndex({
    archive, client, db: store([]), published: never, download: never, indexing: Promise.resolve(catalog),
    onStage: (stage) => assert.equal(stage, "index"),
  });
  const later = await archiveIndex({ archive, client: worker({ built: catalog }), db: store([]), published: async () => [], download: never });
  assert.deepEqual(early, later);
  assert.deepEqual(client.calls, [], "nothing more is asked of the worker");
});
