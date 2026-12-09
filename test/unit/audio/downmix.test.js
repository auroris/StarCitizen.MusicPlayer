// Folding many channels to stereo as Wwise does (src/audio/downmix.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { foldInterleaved, foldPlanes, stereoGains } from "../../../src/audio/downmix.ts";
import { Player } from "../../../src/audio/engine.ts";
import { directPart } from "../../../src/catalog/library-resolve.ts";
import { Recordings } from "../../../src/audio/recordings.ts";

const H = Math.SQRT1_2;

test("5.1 folds as Wwise's table has it, the LFE dropped", () => {
  // FL FR C LFE SL SR
  assert.deepEqual(stereoGains(0x60f, 6), [[1, 0], [0, 1], [H, H], [0, 0], [H, 0], [0, H]]);
});

test("7.1 adds the backs to their sides at -3 dB", () => {
  // FL FR C LFE BL BR SL SR
  assert.deepEqual(stereoGains(0x63f, 8), [[1, 0], [0, 1], [H, H], [0, 0], [H, 0], [0, H], [H, 0], [0, H]]);
});

test("7.1.4 adds the front heights at -3 dB and the back heights at -6 dB", () => {
  // FL FR C LFE BL BR SL SR HFL HFR HBL HBR
  assert.deepEqual(stereoGains(0x2d63f, 12), [
    [1, 0], [0, 1], [H, H], [0, 0], [H, 0], [0, H], [H, 0], [0, H], [H, 0], [0, H], [0.5, 0], [0, 0.5],
  ]);
});

test("quad as the game has it (fronts and sides) folds its sides at -3 dB, not Web Audio's halves", () => {
  assert.deepEqual(stereoGains(0x603, 4), [[1, 0], [0, 1], [H, 0], [0, H]]);
});

test("the other speakers Wwise names have their gains", () => {
  // FL FR TOP HFC
  assert.deepEqual(stereoGains(0x1 | 0x2 | 0x800 | 0x2000, 4), [[1, 0], [0, 1], [H, H], [0.5, 0.5]]);
});

test("nothing is folded without a mask that fits", () => {
  assert.equal(stereoGains(0x3, 2), null, "stereo stays as it is");
  assert.equal(stereoGains(0x4, 1), null, "so does mono");
  assert.equal(stereoGains(0x60f, 2), null, "whatever its mask says");
  for (const mask of [undefined, null, 0, -1, 1.5, "1551"]) assert.equal(stereoGains(mask, 6), null, String(mask));
  assert.equal(stereoGains(0x60f, 8), null, "fewer speakers than channels");
  assert.equal(stereoGains(0x2d63f, 6), null, "more speakers than channels");
  assert.equal(stereoGains(0x13f, 7), null, "a back centre: not in the table");
  assert.equal(stereoGains(0x10000 | 0x603, 5), null, "a height back centre: not in the table");
  assert.equal(stereoGains(0xc0 | 0x3, 4), null, "bits Wwise does not use");
});

test("interleaved samples fold to left and right, scaled", () => {
  const gains = stereoGains(0x60f, 6);
  // Two frames of FL FR C LFE SL SR.
  const samples = new Int16Array([100, 200, 300, 32767, 400, 500, -100, 0, 0, 0, 0, 1000]);
  const [left, right] = foldInterleaved(samples, gains, 2, 0.5);
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-3, a + " ≈ " + b);
  close(left[0], 0.5 * (100 + H * 300 + H * 400));
  close(right[0], 0.5 * (200 + H * 300 + H * 500));
  close(left[1], -50);
  close(right[1], 0.5 * H * 1000);
});

test("channel arrays fold the same, into the arrays given", () => {
  const gains = stereoGains(0x603, 4),
    planes = [[1, 0], [0, 1], [1, 0], [0, 1]].map((p) => Float32Array.from(p)),
    out = [new Float32Array(2), new Float32Array(2)];
  assert.equal(foldPlanes(planes, gains, out)[0], out[0]);
  assert.deepEqual([...out[0]], [Math.fround(1 + H), 0]);
  assert.deepEqual([...out[1]], [0, Math.fround(1 + H)]);
});

test("the player asks for each recording with the channel mask the catalog gives it", () => {
  const media = {
    9: { audio: "audio/9.wem", sampleRate: 44100, channels: 12, channelLayout: 0x2d63f },
    8: { audio: "audio/8.wem", sampleRate: 48000, channels: 2 },
  };
  const player = new Player(media, {}, new Recordings());
  const [twelve] = player.prepare(directPart(9, media[9].audio, 10)).clips,
    [two] = player.prepare(directPart(8, media[8].audio, 10)).clips;
  assert.deepEqual([twelve.stream.rate, twelve.stream.mask], [44100, 0x2d63f]);
  assert.deepEqual([two.stream.rate, two.stream.mask], [48000, undefined]);
});
