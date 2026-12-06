import test from "node:test";
import assert from "node:assert/strict";
import { Player } from "../public/engine.js";

test("decoded audio keeps recently used layers and bypasses oversized clips", async (t) => {
  const player = new Player({});
  const reads = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    reads.push(url);
    return { ok: true, arrayBuffer: async () => url };
  });
  player.ctx = {
    async decodeAudioData(url) {
      // Model stereo PCM sizes without allocating hundreds of MB in the test.
      const mib = url.endsWith("large") ? 301 : 100;
      return { length: (mib * 1024 * 1024) / 8, numberOfChannels: 2 };
    },
  };
  for (const path of ["a", "b", "c", "a", "d", "large", "a", "b"])
    await player.buffer(path);
  assert.deepEqual(reads, ["a", "b", "c", "d", "large", "b"].map(p => "/data/" + p));
});
