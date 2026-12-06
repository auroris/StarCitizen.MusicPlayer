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
