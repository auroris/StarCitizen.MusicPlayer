import test from "node:test";
import assert from "node:assert/strict";
import { encodeFloat32Wav, wavFits } from "../../../src/audio/wav.ts";
import { inspectWem } from "../../../extractor/recordings.ts";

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

test("a WAV too long for RIFF's 32-bit sizes is refused, not wrapped", () => {
  // 58 header bytes, 8 a frame: the RIFF chunk (all but the first 8 bytes) must fit in 32 bits.
  const most = Math.floor((2 ** 32 - 1 - 50) / 8);
  assert.equal(wavFits(most), true, "the longest that fits");
  assert.equal(wavFits(most + 1), false, "one frame more would wrap");
  assert.ok(most / 48000 / 3600 > 3.1 && most / 48000 / 3600 < 3.2, "about 3.1 hours at 48 kHz");
  // Refused before anything is allocated: array-likes that only say how long they are.
  const long = { length: most + 1 };
  assert.throws(() => encodeFloat32Wav(long, long), /too long for a WAV file.*3 h 6 min.*MP3 or Ogg/);
});
