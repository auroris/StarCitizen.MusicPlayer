import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { workerRpc } from "../../../extractor/worker-rpc.ts";
import { handleJob } from "../../../extractor/audio-job.ts";

function fakePort() {
  const port = new EventEmitter();
  port.sent = [];
  port.postMessage = (...args) => port.sent.push(args);
  return port;
}

test("replies resolve or reject the request with the matching id", async () => {
  const port = fakePort();
  const rpc = workerRpc(port);
  const transfer = [new ArrayBuffer(1)];
  const first = rpc.request({ original: "a.wem" }, transfer);
  const second = rpc.request({ bytes: 1 });
  assert.deepEqual(port.sent, [[{ id: 1, original: "a.wem" }, transfer], [{ id: 2, bytes: 1 }, undefined]]);
  assert.equal(port.sent[0][1], transfer);
  port.emit("message", { id: 2, error: "b.wem: bad" });
  port.emit("message", { id: 99, wav: "stray" });
  port.emit("message", { id: 1, wav: "pcm" });
  port.emit("message", { id: 1, wav: "duplicate" });
  assert.equal(await first, "pcm");
  await assert.rejects(second, { message: "b.wem: bad" });
});

test("a worker exit rejects pending and later requests once", async () => {
  const port = fakePort();
  let exits = 0;
  const rpc = workerRpc(port, () => exits++);
  const pending = [rpc.request({}), rpc.request({})];
  port.emit("exit", 3);
  port.emit("error", Error("late"));
  for (const request of pending) await assert.rejects(request, { message: "Audio worker exited (3)" });
  await assert.rejects(rpc.request({}), { message: "Audio worker exited (3)" });
  assert.equal(exits, 1);
  assert.equal(port.sent.length, 2);
});

test("a worker error becomes the failure for every request", async () => {
  const port = fakePort();
  const rpc = workerRpc(port);
  const pending = rpc.request({});
  const error = Error("boom");
  port.emit("error", error);
  port.emit("exit", 1);
  await assert.rejects(pending, (e) => e === error);
  await assert.rejects(rpc.request({}), (e) => e === error);
});

test("a failed post rejects only that request", async () => {
  const port = fakePort();
  const rpc = workerRpc(port);
  port.postMessage = () => { throw Error("not cloneable"); };
  await assert.rejects(rpc.request({}), /not cloneable/);
  port.postMessage = (...args) => port.sent.push(args);
  const ok = rpc.request({});
  port.emit("message", { id: 2, wav: 7 });
  assert.equal(await ok, 7);
});

// A job's dependencies: an archive whose every recording is the bytes 1, 2,
// and a decoder that says what it was asked.
function jobDeps(overrides = {}) {
  const log = { posts: [], opened: [], closed: 0, asked: [] };
  const recording = { size: 2, read: (start, length) => Uint8Array.of(1, 2).subarray(start, start + length), close: () => log.closed++ };
  return {
    log,
    deps: {
      open: (archive, entry) => (log.opened.push([archive, entry]), recording),
      decoder: async () => ({
        async decode(key, source, want, encoded) {
          log.asked.push([key, want, encoded]);
          const bytes = await source.read(0, source.size);
          if (encoded) return { wav: new Uint8Array(bytes) };
          return want ? { wav: Uint8Array.of(7), piece: { start: want.from, frames: want.frames, total: 50 } } : { wav: Uint8Array.from([...bytes, 9]) };
        },
      }),
      post: (...args) => log.posts.push(args),
      ...overrides,
    },
  };
}

test("a job opens its recording, has the decoder answer, transfers the WAV and closes the recording", async () => {
  const { log, deps } = jobDeps();
  await handleJob({ id: 1, archive: "Data.p4k", entry: { offset: 30 } }, deps);
  const [[message, transfer]] = log.posts;
  assert.deepEqual(message, { id: 1, wav: Uint8Array.of(1, 2, 9) });
  assert.deepEqual(transfer, [message.wav.buffer]);
  assert.deepEqual(log.opened, [["Data.p4k", { offset: 30 }]]);
  assert.deepEqual(log.asked, [[JSON.stringify(["Data.p4k", { offset: 30 }]), undefined, undefined]]);
  assert.equal(log.closed, 1);
});

test("a job for a piece is answered with it and where it is; an embedded recording has a key of its own", async () => {
  const { log, deps } = jobDeps();
  await handleJob({ id: 2, archive: "Data.p4k", entry: { offset: 30, start: 8 }, piece: { from: 10, frames: 5 } }, deps);
  assert.deepEqual(log.posts[0][0], { id: 2, wav: Uint8Array.of(7), piece: { start: 10, frames: 5, total: 50 } });
  assert.deepEqual(log.asked, [[JSON.stringify(["Data.p4k", { offset: 30, start: 8 }]), { from: 10, frames: 5 }, undefined]]);
});

test("passthrough posts the recording as it is, in a buffer of its own", async () => {
  const { log, deps } = jobDeps();
  await handleJob({ id: 4, archive: "Data.p4k", entry: { offset: 0 }, passthrough: true }, deps);
  assert.deepEqual(log.posts[0][0].wav, Uint8Array.of(1, 2));
  assert.equal(log.asked[0][2], true);
});

test("failures reply with an error, and the recording is closed all the same", async () => {
  const { log, deps } = jobDeps();
  const failing = (error) => ({ ...deps, decoder: async () => ({ decode: async () => { throw error; } }) });
  await handleJob({ id: 5, archive: "a", entry: {} }, failing(Error("bad header")));
  await handleJob({ id: 6, archive: "a", entry: {} }, failing("plain"));
  await handleJob({ id: 7, archive: "a", entry: {} }, { ...deps, open: () => { throw Error("Invalid archive offset"); } });
  let posts = 0;
  await handleJob({ id: 8, archive: "a", entry: {} }, {
    ...deps,
    post: (...args) => {
      if (!posts++) throw Error("transfer failed");
      log.posts.push(args);
    },
  });
  assert.deepEqual(log.posts, [
    [{ id: 5, error: "WEM: bad header" }],
    [{ id: 6, error: "WEM: plain" }],
    [{ id: 7, error: "WEM: Invalid archive offset" }],
    [{ id: 8, error: "WEM: transfer failed" }],
  ]);
  assert.equal(log.closed, 3, "every recording that was opened");
});
