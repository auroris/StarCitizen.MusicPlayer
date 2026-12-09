import test from "node:test";
import assert from "node:assert/strict";
import { webHost } from "../../../browser/web-hosts.ts";

// A browser as far as webHost looks at one: workers that note their messages,
// channels, and, when asked for, Chromium's userAgentData and a file picker.
function browser({ chromium = false, picker } = {}) {
  const workers = [];
  class Worker {
    constructor(url) {
      this.url = String(url);
      this.sent = [];
      this.terminated = false;
      workers.push(this);
    }
    postMessage(message) {
      this.sent.push(message);
    }
    terminate() {
      this.terminated = true;
    }
  }
  class MessageChannel {
    port1 = { name: "port1" };
    port2 = { name: "port2" };
  }
  return {
    workers,
    scope: {
      Worker, MessageChannel,
      navigator: chromium ? { userAgentData: { brands: [] } } : {},
      ...(picker && { showOpenFilePicker: picker }),
    },
  };
}
// A kept handle whose leave to read is `allowed`, and becomes `asked` when asked for.
function handle(allowed, asked = allowed, file = { name: "Data.p4k" }) {
  const calls = [];
  return {
    calls, name: "Data.p4k",
    queryPermission: async () => (calls.push("query"), allowed),
    requestPermission: async () => (calls.push("request"), (allowed = asked)),
    getFile: async () => (calls.push("file"), file),
  };
}

test("every browser has one archive worker; the music is fingerprinted by a worker of its own, let go after", async () => {
  for (const picker of [undefined, async () => []]) {
    const b = browser({ picker });
    const host = webHost(b.scope);
    const client = host.connect(() => {});
    assert.deepEqual(b.workers.map((w) => w.url.split("/").pop()), ["archive-worker.js"]);
    client.close();
    assert.ok(b.workers[0].terminated);
    const file = { name: "Data.p4k" };
    const entries = { "audio/1.wav": { offset: 10, size: 20, packed: 20, method: 0, encrypted: false } };
    const hashing = host.fingerprint(file, entries);
    const hasher = b.workers[1];
    assert.equal(hasher.url.split("/").pop(), "music-worker.js");
    assert.deepEqual(hasher.sent, [{ file, entries }]);
    hasher.onmessage({ data: { fingerprint: "ab".repeat(32) } });
    assert.equal(await hashing, "ab".repeat(32));
    assert.ok(hasher.terminated);
    const failing = host.fingerprint(file, entries);
    b.workers[2].onmessage({ data: { error: "Incomplete archive read" } });
    await assert.rejects(failing, /Incomplete archive read/);
    assert.ok(b.workers[2].terminated);
  }
  assert.equal(webHost(browser().scope).name, "web");
  assert.equal(webHost(browser({ picker: async () => [] }).scope).name, "chromium");
});

test("without a file picker there is nothing to pick or reopen with, and nothing kept", async () => {
  const host = webHost(browser({ chromium: true }).scope);
  assert.equal(host.pick, null);
  assert.equal(await host.reopen(handle("granted")), null);
  assert.equal(host.handle({}), undefined);
});

test("a picked file keeps its handle, and calling the picker off opens nothing", async () => {
  const kept = handle("granted");
  let answer = [kept];
  const host = webHost(browser({ picker: async () => (Array.isArray(answer) ? answer : Promise.reject(answer)) }).scope);
  const file = await host.pick();
  assert.equal(file.name, "Data.p4k");
  assert.equal(host.handle(file), kept);
  answer = Object.assign(Error("cancelled"), { name: "AbortError" });
  assert.equal(await host.pick(), null);
  answer = Object.assign(Error("not allowed"), { name: "SecurityError" });
  await assert.rejects(host.pick(), /not allowed/);
});

test("a kept handle reopens at once when allowed, asks only when told to, and a gone one opens nothing", async () => {
  const host = webHost(browser({ picker: async () => [] }).scope);
  const allowed = handle("granted");
  const file = await host.reopen(allowed);
  assert.equal(file.name, "Data.p4k");
  assert.equal(host.handle(file), allowed);
  assert.deepEqual(allowed.calls, ["query", "file"]);

  const unasked = handle("prompt", "granted");
  assert.equal(await host.reopen(unasked), null);
  assert.deepEqual(unasked.calls, ["query"]);
  assert.equal((await host.reopen(unasked, true)).name, "Data.p4k");
  assert.deepEqual(unasked.calls, ["query", "query", "request", "file"]);

  const refused = handle("prompt", "denied");
  assert.equal(await host.reopen(refused, true), null);

  const gone = { ...handle("granted"), getFile: async () => { throw Object.assign(Error("gone"), { name: "NotFoundError" }); } };
  assert.equal(await host.reopen(gone), null);
  assert.equal(await host.reopen(undefined), null);
  assert.equal(await host.reopen({}), null);
});
