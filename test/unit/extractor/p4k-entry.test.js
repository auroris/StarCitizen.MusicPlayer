import test from "node:test";
import assert from "node:assert/strict";
import { entryMetadata } from "../../helpers/entry-metadata.js";

test("ZIP64 sizes and P4K encryption survive unrelated and reordered fields", () => {
  const dir = Buffer.alloc(46);
  dir.writeUInt32LE(0xffffffff, 24);
  dir.writeUInt32LE(23, 20);
  dir.writeUInt32LE(0xffffffff, 42);
  const sizes = Buffer.alloc(16);
  sizes.writeBigUInt64LE(44n);
  sizes.writeBigUInt64LE(0x100000002n, 8);
  function field(id, data, inclusive) {
    const header = Buffer.alloc(4);
    header.writeUInt16LE(id);
    header.writeUInt16LE(data.length + (inclusive ? 4 : 0), 2);
    return Buffer.concat([header, data]);
  }
  for (const cig of [true, false]) {
    const extra = Buffer.concat([
      field(123, Buffer.from("padding"), cig),
      ...(cig ? [field(0x5002, Buffer.from([1, 0]), true)] : []),
      field(1, sizes, cig),
    ]);
    assert.deepEqual(entryMetadata(dir, 0, extra), {
      header: 0x100000002,
      packed: 23,
      size: 44,
      encrypted: cig,
    });
    assert.throws(() => entryMetadata(dir, 0, extra.subarray(0, -1)));
  }
});
