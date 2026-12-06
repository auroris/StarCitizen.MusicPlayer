import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { convertRecordings } from "../extractor/convert-recordings.js";
import { writeStaged } from "../extractor/staged-output.js";
import { encodeFlac } from "../extractor/flac-encoder.js";
test("a worker startup failure drains active conversions before staged output is removed", async (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "sc-export-test-"));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  let started = 0,
    closed = 0;
  const recordings = new Map([
    ["1", { channels: 1 }],
    ["2", { channels: 1 }],
  ]);
  const startWorker = async () => {
    if (++started === 2) throw Error("startup failed");
    return {
      async request({ target }) {
        await new Promise((r) => setImmediate(r));
        fs.writeFileSync(target, "partial");
      },
      close() {
        closed++;
      },
    };
  };
  await assert.rejects(
    writeStaged(path.join(parent, "catalog"), async (out) => {
      await convertRecordings(
        out,
        recordings,
        {},
        () => "",
        () => {},
        startWorker,
      );
    }),
    /startup failed/,
  );
  assert.equal(closed, 1);
  assert.deepEqual(fs.readdirSync(parent), []);
});
test("reused and recycled FLAC encoders preserve sample counts and PCM", async () => {
  const wav = Buffer.alloc(44 + 960);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(48000, 24);
  wav.writeUInt32LE(96000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(960, 40);
  for (let i = 0; i < 10; i++) {
    wav.writeInt16LE(1000 * i, 44);
    const flac = Buffer.from(await encodeFlac(wav));
    assert.equal(flac.toString("ascii", 0, 4), "fLaC");
    assert.equal(flac.readBigUInt64BE(18) & ((1n << 36n) - 1n), 480n);
    assert.deepEqual(
      flac.subarray(26, 42),
      createHash("md5").update(wav.subarray(44)).digest(),
    );
  }
});
