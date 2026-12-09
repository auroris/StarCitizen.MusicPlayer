import test from "node:test";
import assert from "node:assert/strict";
import { zip64HeaderOffset, directoryBounds } from "../../../extractor/zip64-directory.ts";

test("ZIP64 locator finds the header and requires it to fit inside the archive", () => {
  const tail = Buffer.alloc(42);
  tail.writeUInt32LE(0x06054b50, 20);
  assert.throws(() => zip64HeaderOffset(tail, 200), /Missing ZIP64/);
  tail.writeUInt32LE(0x07064b50);
  tail.writeBigUInt64LE(144n, 8);
  assert.equal(zip64HeaderOffset(tail, 200), 144);
  assert.throws(() => zip64HeaderOffset(tail, 199), /bounds/);
  tail.writeBigUInt64LE(2n ** 53n, 8);
  assert.throws(() => zip64HeaderOffset(tail, 2 ** 54), /bounds/);
});

test("directory bounds accept empty and large directories and reject invalid headers or spans", () => {
  const header = Buffer.alloc(56);
  assert.throws(() => directoryBounds(header, 100), /Invalid ZIP64 directory/);
  header.writeUInt32LE(0x06064b50);
  assert.throws(() => directoryBounds(header.subarray(0, 55), 100), /Invalid ZIP64 directory/);
  assert.deepEqual(directoryBounds(header, 100), { start: 0, length: 0, files: 0 });
  const start = 2 ** 32 + 3;
  header.writeBigUInt64LE(BigInt(start), 48);
  header.writeBigUInt64LE(7n, 40);
  header.writeBigUInt64LE(1399137n, 32);
  assert.deepEqual(directoryBounds(header, start + 7), { start, length: 7, files: 1399137 }, "with the count of files listed");
  assert.throws(() => directoryBounds(header, start + 6), /bounds/);
});
