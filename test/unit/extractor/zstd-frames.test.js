import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { ZSTD_MAGIC, zstdFramesEnd } from "../../../extractor/zstd-frames.ts";

// Magic, descriptor, optional window byte and content size, then blocks of [header, size].
function frame({ descriptor = 0x20, header = [5], blocks = [[1, 0x41]], checksum = false } = {}) {
  const parts = [Buffer.alloc(4)];
  parts[0].writeUInt32LE(ZSTD_MAGIC);
  parts.push(Buffer.from([descriptor | (checksum ? 4 : 0), ...header]));
  blocks.forEach(([size, fill], i) => {
    const last = i === blocks.length - 1 ? 1 : 0;
    const head = Buffer.alloc(3);
    // Raw block: type 0, payload is size bytes.
    head.writeUIntLE((size << 3) | last, 0, 3);
    parts.push(head, Buffer.alloc(size, fill));
  });
  if (checksum) parts.push(Buffer.alloc(4, 0xcc));
  return Buffer.concat(parts);
}

test("a single frame ends after its last block, ignoring trailing padding", () => {
  const one = frame({ blocks: [[3, 0x61], [2, 0x62]] });
  assert.equal(zstdFramesEnd(Buffer.concat([one, Buffer.alloc(11)])), one.length);
  assert.equal(zstdFramesEnd(one), one.length);
});

test("checksums, window descriptors, RLE blocks and consecutive frames are measured", () => {
  const rle = frame({ blocks: [[200, 0x7a]] });
  rle.writeUIntLE((200 << 3) | (1 << 1) | 1, 6, 3);
  const rleFrame = rle.subarray(0, 10);
  const windowed = frame({ descriptor: 0x00, header: [0x40], checksum: true });
  const both = Buffer.concat([rleFrame, windowed]);
  assert.equal(zstdFramesEnd(Buffer.concat([both, Buffer.alloc(16)])), both.length);
});

test("frames produced by zlib are measured exactly", () => {
  const packed = zlib.zstdCompressSync(Buffer.from("music ".repeat(500)));
  assert.equal(zstdFramesEnd(Buffer.concat([packed, Buffer.alloc(13)])), packed.length);
});

test("truncation anywhere in a frame is reported", () => {
  const whole = frame({ blocks: [[4, 1], [4, 2]], checksum: true });
  for (const length of [4, 5, 7, 9, 13, whole.length - 1])
    assert.throws(() => zstdFramesEnd(whole.subarray(0, length)), /Truncated Zstandard frame/, String(length));
});

test("input that does not start with a Zstandard frame is rejected", () => {
  const one = frame();
  for (const bad of [Buffer.concat([Buffer.alloc(4), one]), Buffer.from([0x50, 0x2a, 0x4d, 0x18, 0, 0, 0, 0]), Buffer.alloc(3)])
    assert.throws(() => zstdFramesEnd(bad), /Invalid Zstandard frame/);
});
