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

test("concurrent buffer requests deduplicate fetches and decodes", async (t) => {
  const player = new Player({});
  let fetches = 0,
    decodes = 0,
    release;
  t.mock.method(globalThis, "fetch", async () => {
    fetches++;
    await new Promise((resolve) => {
      release = resolve;
    });
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
  });
  player.ctx = {
    async decodeAudioData() {
      decodes++;
      return { length: 100, numberOfChannels: 2 };
    },
  };
  const a = player.buffer("shared.wav");
  const b = player.buffer("shared.wav");
  release();
  const [bufA, bufB] = await Promise.all([a, b]);
  assert.equal(bufA, bufB);
  assert.equal(fetches, 1);
  assert.equal(decodes, 1);
});

test("non-repeating clips clamp tiny negative begin trim offsets to zero", () => {
  const starts = [];
  const gainNode = () => ({
    gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {} },
    connect(target) {
      return target;
    },
    disconnect() {},
  });
  const player = new Player({});
  player.ctx = {
    destination: {},
    createGain: gainNode,
    createBufferSource: () => ({
      connect(target) {
        return target;
      },
      start(when, offset, duration) {
        starts.push({ when, offset, duration });
      },
      stop() {},
    }),
  };
  const segment = { id: "s1", durationMs: 5000, tracks: [] };
  const prepared = {
    segment,
    clips: [
      {
        at: 1,
        offset: -0.0005,
        length: 2,
        source: 2,
        path: "clip.wav",
        track: "t1",
        envelopes: [],
      },
    ],
    buffers: new Map([["clip.wav", { duration: 2 }]]),
  };
  player.schedule(prepared, 0, 0, 0, {});
  assert.equal(starts.length, 1);
  assert.equal(starts[0].offset, 0);
});
