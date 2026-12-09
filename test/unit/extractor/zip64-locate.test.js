import test from "node:test";
import assert from "node:assert/strict";
import { locateDirectory, ZIP_TAIL_SIZE } from "../../../extractor/zip64-directory.ts";
import { parseBuildManifest } from "../../../extractor/build-manifest.ts";

// Directory at 0 (1 byte), ZIP64 header at 1, locator at 57, end record at 77.
function archive() {
  const bytes = Buffer.alloc(99);
  bytes.writeUInt32LE(0x06064b50, 1);
  bytes.writeBigUInt64LE(1n, 41);
  bytes.writeUInt32LE(0x07064b50, 57);
  bytes.writeBigUInt64LE(1n, 65);
  bytes.writeUInt32LE(0x06054b50, 77);
  return bytes;
}

test("locating the directory reads the tail, then the ZIP64 header", () => {
  const bytes = archive(), reads = [];
  const read = (offset, length) => (reads.push([offset, length]), bytes.subarray(offset, offset + length));
  assert.deepEqual(locateDirectory(bytes.length, read), { start: 0, length: 1, files: 0 });
  assert.deepEqual(reads, [[0, 99], [1, 56]]);
});

test("async readers get a promise with the same bounds and errors", async () => {
  const bytes = archive();
  const read = async (offset, length) => bytes.subarray(offset, offset + length);
  assert.deepEqual(await locateDirectory(bytes.length, read), { start: 0, length: 1, files: 0 });
  const broken = Buffer.from(bytes);
  broken.writeUInt32LE(0, 57);
  await assert.rejects(locateDirectory(broken.length, async (o, n) => broken.subarray(o, o + n)), /Missing ZIP64/);
  assert.throws(() => locateDirectory(broken.length, (o, n) => broken.subarray(o, o + n)), /Missing ZIP64/);
});

test("only the last ZIP_TAIL_SIZE bytes are read from large archives", () => {
  const size = ZIP_TAIL_SIZE + 1000;
  assert.throws(() => locateDirectory(size, (offset, length) => {
    assert.deepEqual([offset, length], [1000, ZIP_TAIL_SIZE]);
    return Buffer.alloc(length);
  }), /Missing ZIP64/);
});

test("build manifests yield the version and build id, or throw on invalid JSON", () => {
  assert.deepEqual(parseBuildManifest('{"Data":{"Version":"4.1","BuildId":"99"}}'), { version: "4.1", buildId: "99" });
  assert.deepEqual(parseBuildManifest(Buffer.from('{"Data":{}}')), { version: null, buildId: null });
  assert.deepEqual(parseBuildManifest("null"), { version: null, buildId: null });
  assert.deepEqual(parseBuildManifest(null), { version: null, buildId: null });
  assert.throws(() => parseBuildManifest("{nope"), SyntaxError);
});
