import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAudioService } from "../desktop/audio-service.cjs";
import { entryDigest } from "../desktop/entry-digest.cjs";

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
        request: ({ bytes }) =>
          new Promise((resolve) => {
            inFlight++;
            maxInFlight = Math.max(maxInFlight, inFlight);
            resolvers.push(() => {
              inFlight--;
              resolve(Buffer.from("WAV:" + bytes.toString("ascii")));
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

test("an embedded WEM reaches the worker as its own transferred bytes, not the whole bank", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-embed-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archive = path.join(dir, "Data.p4k");
  fs.writeFileSync(archive, "BANKHEADER" + "CLIP" + "x".repeat(4096));
  const stat = fs.statSync(archive),
    install = { archive, size: stat.size, mtime: stat.mtimeMs, key: "embed" };
  let received;
  const service = createAudioService({
    startWorker: () => ({
      request(job, transfer) {
        received = { length: job.bytes.byteLength, backing: job.bytes.buffer.byteLength, transfer };
        return Promise.resolve(new Uint8Array(Buffer.from("WAV:" + Buffer.from(job.bytes).toString("ascii"))));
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
  assert.equal(received.length, 4);
  assert.equal(received.backing, 4);
  assert.equal(received.transfer.length, 1);
  assert.equal(received.transfer[0].byteLength, 4);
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
  for (const result of failed) {
    assert.equal(result.status, "rejected");
    assert.match(result.reason.message, /^Install changed/);
  }
});
