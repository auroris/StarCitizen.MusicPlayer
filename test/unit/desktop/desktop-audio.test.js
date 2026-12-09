import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAudioService } from "../../../desktop/audio-service.ts";
import { openRecording } from "../../../extractor/archive.ts";
import { entryDigest } from "../../../desktop/entry-digest.ts";

// The bytes a fake worker answers with: the whole recording the entry names.
function readRecording(archive, entry) {
  const recording = openRecording(archive, entry);
  try {
    return recording.read(0, recording.size);
  } finally {
    recording.close();
  }
}

test("only the locally indexed recording map matches for this installation", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-index-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const entries = { "track.ogg": { offset: 30, packed: 10 } };
  const digest = entryDigest(dir, "build A");
  assert.equal(await digest.matches(entries), false);
  await digest.record(entries);
  assert.equal(await entryDigest(dir, "build A").matches(structuredClone(entries)), true);
  assert.equal(await entryDigest(dir, "build B").matches(entries), false);
  entries["track.ogg"].offset++;
  assert.equal(await digest.matches(entries), false);
});

test("the desktop audio service serves archive ranges and clears old entries on install selection", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-range-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archive = path.join(dir, "Data.p4k");
  fs.writeFileSync(archive, "__OggSsample");
  const stat = fs.statSync(archive),
    install = { archive, size: stat.size, mtime: stat.mtimeMs, key: "first" };
  const service = createAudioService();
  t.after(() => service.close());
  service.select(install);
  service.mount({
    "track.ogg": { offset: 2, size: 10, packed: 10, method: 0 },
  });
  const request = new Request("https://player/data/track.ogg", {
    headers: { Range: "bytes=1-3" },
  });
  const partial = await service.audio(request, "track.ogg");
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get("Content-Range"), "bytes 1-3/10");
  assert.equal(await partial.text(), "ggS");
  service.select({ ...install, key: "second" });
  assert.equal((await service.audio(request, "track.ogg")).status, 404);
});

test("the desktop audio service parallelizes concurrent WEM decodes across workers", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-pool-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archive = path.join(dir, "Data.p4k");
  fs.writeFileSync(archive, "AAAABBBB");
  const stat = fs.statSync(archive),
    install = { archive, size: stat.size, mtime: stat.mtimeMs, key: "pool" };
  let spawned = 0,
    inFlight = 0,
    maxInFlight = 0;
  const resolvers = [];
  const service = createAudioService({
    maxWorkers: 2,
    startWorker: () => {
      spawned++;
      return {
        request: ({ archive, entry }) =>
          new Promise((resolve) => {
            inFlight++;
            maxInFlight = Math.max(maxInFlight, inFlight);
            resolvers.push(() => {
              inFlight--;
              resolve(Buffer.from("WAV:" + readRecording(archive, entry).toString("ascii")));
            });
          }),
        close() {},
      };
    },
  });
  t.after(() => service.close());
  service.select(install);
  service.mount({
    "audio/a.wav": { offset: 0, size: 4, packed: 4, method: 0 },
    "audio/b.wav": { offset: 4, size: 4, packed: 4, method: 0 },
  });
  const reqA = service.audio(new Request("https://player/data/audio/a.wav"), "audio/a.wav");
  const reqB = service.audio(new Request("https://player/data/audio/b.wav"), "audio/b.wav");
  while (resolvers.length < 2) await new Promise((r) => setImmediate(r));
  assert.equal(spawned, 2);
  assert.equal(maxInFlight, 2);
  resolvers.forEach((fn) => fn());
  const [resA, resB] = await Promise.all([reqA, reqB]);
  assert.equal(await resA.text(), "WAV:AAAA");
  assert.equal(await resB.text(), "WAV:BBBB");
});

test("an embedded WEM is read and sliced by the worker using its archive descriptor", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-embed-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archive = path.join(dir, "Data.p4k");
  fs.writeFileSync(archive, "BANKHEADER" + "CLIP" + "x".repeat(4096));
  const stat = fs.statSync(archive),
    install = { archive, size: stat.size, mtime: stat.mtimeMs, key: "embed" };
  let received;
  const service = createAudioService({
    startWorker: () => ({
      async request(job) {
        received = job;
        return Buffer.from("WAV:" + readRecording(job.archive, job.entry).toString("ascii"));
      },
      close() {},
    }),
  });
  t.after(() => service.close());
  service.select(install);
  service.mount({
    "bank/clip.wem": { offset: 0, size: stat.size, packed: stat.size, method: 0, start: 10, length: 4 },
  });
  const response = await service.audio(new Request("https://player/data/bank/clip.wem"), "bank/clip.wem");
  assert.equal(await response.text(), "WAV:CLIP");
  assert.equal(received.archive, archive);
  assert.equal(received.entry.start, 10);
  assert.equal(received.entry.length, 4);
  assert.equal(received.bytes, undefined);
});

test("concurrent requests after Data.p4k is touched share one install check", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-touch-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archive = path.join(dir, "Data.p4k");
  fs.writeFileSync(archive, "__OggSsample");
  const stat = fs.statSync(archive);
  let calls = 0,
    latestKey = "touched";
  const service = createAudioService({
    identifyInstall: async (folder) => {
      calls++;
      assert.equal(folder, dir);
      await new Promise((r) => setTimeout(r, 20));
      return { key: latestKey, size: stat.size, mtime: stat.mtimeMs };
    },
  });
  t.after(() => service.close());
  const install = { folder: dir, archive, size: stat.size, mtime: stat.mtimeMs - 1000, key: "touched" };
  service.select(install);
  const entry = { offset: 2, size: 10, packed: 10, method: 0 };
  service.mount({ "a.ogg": entry, "b.ogg": entry, "c.ogg": entry });
  const responses = await Promise.all(
    ["a.ogg", "b.ogg", "c.ogg", "a.ogg"].map((name) =>
      service.audio(new Request("https://player/data/" + name), name),
    ),
  );
  assert.deepEqual(responses.map((r) => r.status), [200, 200, 200, 200]);
  assert.equal(calls, 1);
  assert.equal(install.mtime, stat.mtimeMs);
  await service.audio(new Request("https://player/data/a.ogg"), "a.ogg");
  assert.equal(calls, 1);

  install.mtime--;
  latestKey = "rebuilt";
  const failed = await Promise.allSettled(
    ["a.ogg", "b.ogg"].map((name) => service.audio(new Request("https://player/data/" + name), name)),
  );
  assert.equal(calls, 2);
  await assert.rejects(service.audio(new Request("https://player/data/a.ogg"), "a.ogg"), /Install changed/);
  assert.equal(calls, 2);
  for (const result of failed) {
    assert.equal(result.status, "rejected");
    assert.match(result.reason.message, /^Install changed/);
  }
});

test("shutdown ends active and waiting reads without opening another worker", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-audio-close-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archive = path.join(dir, "Data.p4k");
  fs.writeFileSync(archive, "abcd");
  const stat = fs.statSync(archive);
  let started, finish, calls = 0;
  const running = new Promise(resolve => { started = resolve; });
  const service = createAudioService({ maxWorkers: 1, startWorker: () => ({
    request() {
      calls++;
      started();
      return new Promise((resolve, reject) => { finish = reject; });
    },
    close() { finish(Error("Audio worker exited (1)")); },
  }) });
  t.after(() => service.close());
  service.select({ archive, key: "a", size: 4, mtime: stat.mtimeMs });
  const entry = { offset: 0, size: 4, packed: 4, method: 0 };
  service.mount({ a: entry, b: entry });
  const req = new Request("https://player/");
  const crash = assert.rejects(service.audio(req, "a"), /Audio worker exited/);
  await running;
  finish(Error("Audio worker exited (1)"));
  await crash;
  const restarted = new Promise(resolve => { started = resolve; });
  const first = service.audio(req, "a");
  await restarted;
  const second = service.audio(req, "b");
  service.close();
  assert.deepEqual((await Promise.all([first, second])).map(r => r.status), [503, 503]);
  assert.equal(calls, 2);
});

test("pieces are decoded as asked and kept by nobody; only the last whole recording stays for its byte ranges", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-piece-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archive = path.join(dir, "Data.p4k");
  fs.writeFileSync(archive, "AAAABBBB");
  const stat = fs.statSync(archive),
    install = { archive, size: stat.size, mtime: stat.mtimeMs, key: "piece" };
  const jobs = [];
  const service = createAudioService({
    startWorker: () => ({
      async request(job) {
        jobs.push(job);
        // The first recording can be cut; the second cannot.
        if (job.piece && job.entry.offset === 0)
          return { wav: Buffer.from("PIECE" + job.piece.from), piece: { start: job.piece.from, frames: 5, total: 12 } };
        return Buffer.from("WHOLE" + job.entry.offset);
      },
      close() {},
    }),
  });
  t.after(() => service.close());
  service.select(install);
  service.mount({
    "audio/a.wav": { offset: 0, size: 4, packed: 4, method: 0 },
    "audio/b.wav": { offset: 4, size: 4, packed: 4, method: 0 },
  });
  const get = (name, piece, headers) => service.audio(new Request("https://player/data/" + name, { headers }), name, piece);
  const first = await get("audio/a.wav", { from: 5, frames: 5 });
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("X-Audio-Piece"), "5 5 12");
  assert.equal(first.headers.get("Cache-Control"), "no-store");
  assert.equal(await first.text(), "PIECE5");
  assert.deepEqual(jobs[0].piece, { from: 5, frames: 5 });
  await get("audio/a.wav", { from: 5, frames: 5 });
  assert.equal(jobs.length, 2, "asked again, decoded again: the service keeps no pieces");

  const whole = await get("audio/b.wav", { from: 0, frames: 5 });
  assert.equal(whole.headers.get("X-Audio-Piece"), null, "it cannot be cut: this is all of it");
  assert.equal(await whole.text(), "WHOLE4");
  const range = await get("audio/b.wav", null, { Range: "bytes=0-4" });
  assert.equal(range.status, 206);
  assert.equal(await range.text(), "WHOLE");
  assert.equal(jobs.length, 3, "an audio element's ranges come from the recording served last");
  await get("audio/a.wav");
  await get("audio/b.wav");
  assert.equal(jobs.length, 5, "and from no further back");
});
