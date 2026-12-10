import test from "node:test";
import assert from "node:assert/strict";
import { archiveClient } from "../../../browser/archive-client.ts";

function fakeWorker() {
  return {
    sent: [],
    terminated: 0,
    postMessage(message) {
      this.sent.push(message);
    },
    terminate() {
      this.terminated++;
    },
    reply(data) {
      this.onmessage({ data });
    },
  };
}

test("calls resolve with their reply's result; progress goes to the reporter", async () => {
  const worker = fakeWorker(), progress = [];
  const client = archiveClient(worker, (p) => progress.push(p));
  const open = client.call("open", "file");
  const read = client.call("read", "a.wem");
  assert.deepEqual(worker.sent, [{ id: 1, method: "open", value: "file" }, { id: 2, method: "read", value: "a.wem" }]);
  worker.reply({ progress: { step: "scan" } });
  worker.reply({ id: 2, error: "Unknown recording" });
  worker.reply({ id: 1, result: { size: 3 } });
  assert.deepEqual(await open, { size: 3 });
  await assert.rejects(read, { message: "Unknown recording" });
  assert.deepEqual(progress, [{ step: "scan" }]);
});

test("a reply for no pending call is ignored", async () => {
  const worker = fakeWorker();
  const client = archiveClient(worker, () => {});
  const call = client.call("index");
  worker.reply({ id: 7, result: "stray" });
  worker.reply({ id: 1, result: "catalog" });
  worker.reply({ id: 1, result: "duplicate" });
  assert.equal(await call, "catalog");
});

test("a failed worker rejects pending and later calls and is terminated", async () => {
  const worker = fakeWorker();
  const client = archiveClient(worker, () => {});
  const pending = client.call("index");
  worker.onerror(new Event("error"));
  worker.onmessageerror(new Event("messageerror"));
  const stopped = { message: "The archive worker stopped. Reopen the archive to try again." };
  await assert.rejects(pending, stopped);
  await assert.rejects(client.call("read", "a.wem"), stopped);
  assert.equal(worker.terminated, 1);
  assert.equal(worker.sent.length, 1);
});

test("closing the client rejects pending and future calls", async () => {
  const worker = fakeWorker(), client = archiveClient(worker, () => {});
  const pending = client.call("index");
  client.close();
  client.close();
  await assert.rejects(pending, /stopped/);
  await assert.rejects(client.call("read", "recording"), /stopped/);
  assert.equal(worker.terminated, 1);
});
