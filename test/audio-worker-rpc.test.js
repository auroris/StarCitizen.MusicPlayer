import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { workerRpc } from "../extractor/worker-rpc.js";
import { handleJob } from "../extractor/audio-job.js";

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

function jobDeps(overrides = {}) {
  const log = { posts: [], writes: [], reads: [] };
  return {
    log,
    deps: {
      readRecording: (archive, entry) => (log.reads.push([archive, entry]), Uint8Array.of(1, 2)),
      readFile: (file) => (log.reads.push(file), Uint8Array.of(3)),
      writeFile: (file, data) => log.writes.push([file, data]),
      decode: async (input) => Uint8Array.from([...input, 9]),
      encodeFlac: async (wav) => "flac:" + wav.join(","),
      post: (...args) => log.posts.push(args),
      ...overrides,
    },
  };
}

test("returned WAVs transfer their buffer; written targets reply with the id only", async () => {
  const { log, deps } = jobDeps();
  await handleJob({ id: 1, archive: "Data.p4k", entry: { offset: 0 } }, deps);
  const [[message, transfer]] = log.posts;
  assert.deepEqual(message, { id: 1, wav: Uint8Array.of(1, 2, 9) });
  assert.deepEqual(transfer, [message.wav.buffer]);
  assert.equal(transfer[0], message.wav.buffer);

  await handleJob({ id: 2, original: "a.wem", target: "a.flac" }, deps);
  await handleJob({ id: 3, bytes: Uint8Array.of(5), target: "b.wav", passthrough: true }, deps);
  assert.deepEqual(log.posts.slice(1), [[{ id: 2 }], [{ id: 3 }]]);
  assert.deepEqual(log.writes, [["a.flac", "flac:3,9"], ["b.wav", Uint8Array.of(5)]]);
  assert.deepEqual(log.reads, [["Data.p4k", { offset: 0 }], "a.wem"]);
});

test("passthrough copies the input instead of decoding it", async () => {
  const input = Uint8Array.of(4, 5);
  const { log, deps } = jobDeps({ decode: () => assert.fail("decoded") });
  await handleJob({ id: 4, bytes: input, passthrough: true }, deps);
  const wav = log.posts[0][0].wav;
  assert.deepEqual(wav, input);
  assert.notEqual(wav.buffer, input.buffer);
});

test("failures reply with the original name or WEM as a prefix", async () => {
  const { log, deps } = jobDeps({ decode: async () => { throw Error("bad header"); } });
  await handleJob({ id: 5, original: "x/a.wem" }, deps);
  await handleJob({ id: 6, bytes: Uint8Array.of(1) }, { ...deps, decode: async () => { throw "plain"; } });
  let posts = 0;
  await handleJob({ id: 7, bytes: Uint8Array.of(1) }, {
    ...deps,
    post: (...args) => {
      if (!posts++) throw Error("transfer failed");
      log.posts.push(args);
    },
    decode: async (input) => input,
  });
  assert.deepEqual(log.posts, [
    [{ id: 5, error: "x/a.wem: bad header" }],
    [{ id: 6, error: "WEM: plain" }],
    [{ id: 7, error: "WEM: transfer failed" }],
  ]);
});
