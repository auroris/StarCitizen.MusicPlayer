import test from "node:test";
import assert from "node:assert/strict";
import { encodeFloat32Wav } from "../public/wav.js";
import { inspectWem } from "../extractor/recordings.js";

test("encodeFloat32Wav writes a valid stereo IEEE float WAV with interleaved samples", () => {
  const left = new Float32Array([0.25, -0.5, 0.75]);
  const right = new Float32Array([-0.25, 0.5, -0.75]);
  const wav = encodeFloat32Wav(left, right, 48000);
  const buf = Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(buf.length, 58 + 3 * 2 * 4);
  assert.deepEqual(inspectWem(buf), {
    silent: false,
    sampleRate: 48000,
    channels: 2,
    samples: 3,
    channelLayout: 0,
    loopingInfo: null,
    durationSeconds: 3 / 48000,
  });
  assert.equal(buf.toString("ascii", 38, 42), "fact");
  assert.equal(buf.readUInt32LE(46), 3);
  const view = new DataView(wav.buffer, wav.byteOffset + 58);
  assert.equal(view.getFloat32(0, true), 0.25);
  assert.equal(view.getFloat32(4, true), -0.25);
  assert.equal(view.getFloat32(8, true), -0.5);
  assert.equal(view.getFloat32(12, true), 0.5);
  assert.equal(view.getFloat32(16, true), 0.75);
  assert.equal(view.getFloat32(20, true), -0.75);
});
