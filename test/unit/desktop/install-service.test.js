import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { EventEmitter } from "node:events";
import { createInstallService } from "../../../desktop/install-service.ts";
import { entryDigest } from "../../../desktop/entry-digest.ts";

const A = { key: "key-a", folder: "A", build: "1", channel: "LIVE" };
const B = { key: "key-b", folder: "B", build: "2", channel: "PTU" };
const catalog = { entries: { "audio/1.wav": { offset: 1 } } };

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => ([resolve, reject] = [res, rej]));
  return { promise, resolve, reject };
}

// A regression here shows up as a promise that never settles, so every test
// has a deadline instead of hanging the run.
const test = (name, fn) => nodeTest(name, { timeout: 5000 }, fn);

// Like a worker thread: terminating it makes it exit, and it exits only once.
// `stopping` holds the exit back; `stuck` makes terminate itself fail.
class FakeWorker extends EventEmitter {
  terminated = false;
  async terminate() {
    if (this.stuck) throw Error("worker would not stop");
    if (this.terminated) return;
    this.terminated = true;
    await this.stopping?.promise;
    this.emit("exit", 1);
  }
}

async function setup(t, options = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sc-install-service-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const calls = { select: [], mount: [], identify: [], progress: [], workers: [] };
  const service = createInstallService({
    select: options.select ?? (async (choose) => choose),
    identify:
      options.identify ??
      (async (folder) => {
        calls.identify.push(folder);
        return [A, B].find((install) => install.folder === folder);
      }),
    startWorker(folder) {
      const worker = new FakeWorker();
      worker.folder = folder;
      calls.workers.push(worker);
      return worker;
    },
    localEntries: (key) => entryDigest(directory, key),
    audioService: {
      select: (install) => calls.select.push(install),
      mount: (map) => calls.mount.push(map),
    },
    onProgress: (progress) => calls.progress.push(progress),
  });
  return { service, calls, recorded: (key) => entryDigest(directory, key).matches(catalog.entries) };
}

test("an index is recorded for its install and only that index can be mounted", async (t) => {
  const { service, calls } = await setup(t);
  await assert.rejects(service.index(A.key), /Invalid index request/);
  assert.deepEqual(await service.install(A), A);
  assert.deepEqual(calls.select, [A]);
  await assert.rejects(service.index(B.key), /Invalid index request/);
  assert.equal(await service.mount(A.key, catalog.entries), false, "nothing is indexed yet");

  const indexed = service.index(A.key);
  await assert.rejects(service.index(A.key), /Invalid index request/);
  await assert.rejects(service.install(B), /Indexing is already running/);
  const [worker] = calls.workers;
  assert.equal(worker.folder, A.folder);
  worker.emit("message", { progress: { step: "scan" } });
  worker.emit("message", { catalog });
  assert.equal(await indexed, catalog);
  assert.deepEqual(calls.progress, [{ step: "scan" }]);
  assert.equal(worker.terminated, true);

  assert.equal(await service.mount(A.key, { "audio/1.wav": { offset: 2 } }), false);
  assert.deepEqual(calls.mount, []);
  assert.equal(await service.mount(A.key, catalog.entries), true);
  assert.deepEqual(calls.mount, [catalog.entries]);
  await assert.rejects(service.mount(B.key, catalog.entries), /Archive changed/);
});

test("a reloaded page's first mount cancels the index its old page started", async (t) => {
  const { service, calls, recorded } = await setup(t);
  await service.install(A);
  const indexed = service.index(A.key);
  const failed = assert.rejects(indexed, /Indexer exited/);
  assert.equal(await service.mount(null), true);
  await failed;
  assert.equal(calls.workers[0].terminated, true);
  assert.equal(calls.select.at(-1), null);
  assert.equal(await recorded(A.key), false);
  // The new page can pick its install and index straight away.
  await service.install(A);
  const again = service.index(A.key);
  calls.workers[1].emit("message", { catalog });
  assert.equal(await again, catalog);
  assert.equal(await recorded(A.key), true);
});

test("a cancel that arrives after the worker finished still records nothing", async (t) => {
  const check = deferred();
  const { service, calls, recorded } = await setup(t, { identify: () => check.promise });
  await service.install(A);
  const indexed = service.index(A.key);
  const failed = assert.rejects(indexed, /cancelled/);
  calls.workers[0].emit("message", { catalog });
  const unmounted = service.mount(null);
  check.resolve(A);
  await failed;
  assert.equal(await unmounted, true);
  assert.equal(await recorded(A.key), false);
});

test("a cancelled index sends the reloaded page no more progress", async (t) => {
  const { service, calls } = await setup(t);
  await service.install(A);
  const failed = assert.rejects(service.index(A.key), /Indexer exited/);
  const [worker] = calls.workers;
  worker.stopping = deferred();
  worker.emit("message", { progress: { step: "scan" } });
  const unmounted = service.mount(null);
  worker.emit("message", { progress: { step: "dump" } });
  assert.deepEqual(calls.progress, [{ step: "scan" }]);
  assert.equal(calls.select.at(-1), A, "the install stays until the index has stopped");
  worker.stopping.resolve();
  assert.equal(await unmounted, true);
  await failed;
  assert.equal(calls.select.at(-1), null);
});

test("a worker that fails to stop neither fails the index nor blocks the next one", async (t) => {
  const { service, calls, recorded } = await setup(t);
  await service.install(A);
  const indexed = service.index(A.key);
  calls.workers[0].stuck = true;
  calls.workers[0].emit("message", { catalog });
  assert.equal(await indexed, catalog);
  assert.equal(await recorded(A.key), true);
  assert.equal(await service.mount(null), true);
  await service.install(B);
  const again = service.index(B.key);
  // Nor does one whose terminate throws outright instead of rejecting.
  calls.workers[1].terminate = () => {
    throw Error("worker would not stop");
  };
  calls.workers[1].emit("message", { catalog });
  assert.equal(await again, catalog);
  service.close();
  await assert.rejects(service.index(B.key), /Invalid index request/);
});

test("an install picked while another is being indexed does not replace it", async (t) => {
  const picked = deferred();
  const { service, calls, recorded } = await setup(t, {
    select: (choose) => (choose === B ? picked.promise : choose),
  });
  await service.install(A);
  const switching = service.install(B);
  const indexed = service.index(A.key);
  picked.resolve(B);
  await assert.rejects(switching, /Indexing is already running/);
  assert.deepEqual(calls.select, [A]);
  calls.workers[0].emit("message", { catalog });
  assert.equal(await indexed, catalog);
  assert.deepEqual(calls.identify, [A.folder], "the indexed install is the one checked");
  assert.equal(await recorded(A.key), true);
  assert.equal(await service.mount(A.key, catalog.entries), true);
});

test("an index of an install that changed underneath it is discarded", async (t) => {
  const { service, calls, recorded } = await setup(t, {
    identify: async () => ({ ...A, key: "key-a-updated" }),
  });
  await service.install(A);
  const indexed = service.index(A.key);
  calls.workers[0].emit("message", { catalog });
  await assert.rejects(indexed, /game updated while indexing/);
  assert.equal(await recorded(A.key), false);
  assert.equal(await service.mount(A.key, catalog.entries), false);
});

test("a crashed index worker fails the index and leaves the service usable", async (t) => {
  const { service, calls } = await setup(t);
  await service.install(A);
  const indexed = service.index(A.key);
  calls.workers[0].emit("error", Error("out of memory"));
  await assert.rejects(indexed, /out of memory/);
  const again = service.index(A.key);
  calls.workers[1].emit("message", { catalog });
  assert.equal(await again, catalog);
});

test("reset invalidates a pending picker and rejects missing keys", async t => {
  const picked = deferred();
  const { service, calls } = await setup(t, { select: () => picked.promise });
  await assert.rejects(service.index(undefined), /Invalid index request/);
  await assert.rejects(service.mount(undefined, {}), /Archive changed/);
  const pending = service.install(A);
  await assert.rejects(service.install(B), /selection unavailable/);
  await service.mount(null);
  picked.resolve(A);
  assert.equal(await pending, null);
  assert.deepEqual(calls.select, [null]);
});
