import test from "node:test";
import assert from "node:assert/strict";
import { prefetchReads } from "../../../extractor/gathered-reads.ts";

// The runs read ahead, by `readAt` itself, one at a time: a promise of the
// readAt that answers from them.
const gatherReads = (spans, readAt, options) =>
  prefetchReads(spans, readAt, async (offset, length) => readAt(offset, length), { inFlight: 1, ...options });

// A file whose every byte says where it is, and a record of what was read.
function file(size = 4000) {
  const bytes = Buffer.alloc(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + (i >> 8)) & 255;
  const reads = [];
  const readAt = (offset, length) => {
    reads.push([offset, length]);
    if (offset < 0 || length < 0 || offset + length > size) throw Error("Invalid archive range");
    return bytes.subarray(offset, offset + length);
  };
  return { bytes, reads, readAt };
}
const options = { gap: 10, limit: 100, budget: 1000 };

test("stretches that touch or nearly touch are read in one read, others each in their own", async () => {
  const f = file();
  // Given out of order: two that overlap, one within the gap of them, one far off.
  const near = await gatherReads([[500, 520], [40, 60], [50, 70], [78, 90]], f.readAt, options);
  for (const [offset, length] of [[78, 12], [40, 20], [55, 15], [500, 20], [45, 40], [89, 1], [40, 0]])
    assert.deepEqual(near(offset, length), f.bytes.subarray(offset, offset + length), `[${offset}, +${length})`);
  assert.deepEqual(f.reads, [[40, 50], [500, 20]]);
});

test("a range not wholly inside a planned run is read as it would have been", async () => {
  const f = file();
  const near = await gatherReads([[40, 60], [200, 220]], f.readAt, options);
  for (const [offset, length] of [[30, 20], [50, 20], [100, 5], [219, 2], [0, 10], [3000, 100]])
    assert.deepEqual(near(offset, length), f.bytes.subarray(offset, offset + length), `[${offset}, +${length})`);
  // The runs first, read ahead; then each range on its own.
  assert.deepEqual(f.reads, [[40, 20], [200, 20], [30, 20], [50, 20], [100, 5], [219, 2], [0, 10], [3000, 100]]);
  // What the archive refuses it still refuses.
  assert.throws(() => near(3990, 20), /Invalid archive range/);
  assert.throws(() => near(40, -1), /Invalid archive range/);
});

test("a range that is not whole bytes is the reader's to answer, inside a run or not", async () => {
  const asked = [];
  // A reader as strict as the web player's: whole numbers or nothing.
  const strict = (offset, length) => {
    asked.push([offset, length]);
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length)) throw Error("Invalid archive range");
    return Buffer.alloc(length, offset & 255);
  };
  const near = await gatherReads([[70, 110]], strict, options);
  assert.equal(near(71, 31).length, 31);
  for (const [offset, length] of [[71.5, 31], [72, 3.5], [71.5, 0], [NaN, 4], [72, NaN], [72, Infinity], ["72", 4]])
    assert.throws(() => near(offset, length), /Invalid archive range/, `[${offset}, +${length})`);
  assert.equal(asked.length, 8, "each was put to the reader");
});

test("a run that cannot be read is given up, and what lies in it read as it would have been", async () => {
  const f = file();
  // A stretch reaching past the end of the 4000-byte archive: its run's read fails.
  const near = await gatherReads([[3990, 4010], [100, 120]], f.readAt, options);
  assert.deepEqual(near(3995, 5), f.bytes.subarray(3995, 4000));
  assert.deepEqual(near(3990, 10), f.bytes.subarray(3990, 4000));
  assert.throws(() => near(3990, 20), /Invalid archive range/);
  // The run was tried once, ahead; the other run is untouched by its failure.
  assert.deepEqual(f.reads, [[100, 20], [3990, 20], [3995, 5], [3990, 10], [3990, 20]]);
  assert.deepEqual(near(105, 10), f.bytes.subarray(105, 115));
  // An archive that fails outright says so through the direct read.
  let failing = true;
  const flaky = await gatherReads([[10, 30]], (offset, length) => {
    if (failing) throw Error("The archive changed while it was read");
    return f.bytes.subarray(offset, offset + length);
  }, options);
  assert.throws(() => flaky(12, 4), /The archive changed while it was read/);
  failing = false;
  assert.deepEqual(flaky(12, 4), f.bytes.subarray(12, 16));
});

test("a run stops growing at the limit, and a stretch longer than it is a run of its own", async () => {
  const f = file();
  // Ten stretches of 30 bytes, 5 apart: three fit in a run of 100.
  const spans = Array.from({ length: 10 }, (_, i) => [100 + i * 35, 130 + i * 35]);
  const near = await gatherReads([...spans, [1000, 1300]], f.readAt, options);
  for (const [start, end] of spans) assert.deepEqual(near(start, end - start), f.bytes.subarray(start, end));
  assert.deepEqual(near(1100, 200), f.bytes.subarray(1100, 1300));
  assert.deepEqual(f.reads, [[100, 100], [205, 100], [310, 100], [415, 30], [1000, 300]]);
});

test("where the limit parts overlapping stretches the runs meet without overlapping", async () => {
  const f = file();
  // Each reaches 60 on from its start, 40 apart: every stretch overlaps the next.
  const spans = Array.from({ length: 6 }, (_, i) => [i * 40, i * 40 + 60]);
  const near = await gatherReads(spans, f.readAt, options);
  for (const [start, end] of spans)
    assert.deepEqual(near(start, end - start), f.bytes.subarray(start, end), `[${start}, ${end})`);
  // Runs [0, 100), [100, 180) and [180, 260): the stretches across the two
  // seams, [80, 140) and [160, 220), are read on their own.
  assert.deepEqual(f.reads, [[0, 100], [100, 80], [180, 80], [80, 60], [160, 60]]);
  // Whatever lies inside one run comes from it, part of a stretch or not.
  f.reads.length = 0;
  for (const [offset, length] of [[90, 10], [100, 5], [150, 30], [181, 79], [0, 100]])
    assert.deepEqual(near(offset, length), f.bytes.subarray(offset, offset + length));
  assert.deepEqual(f.reads, []);
});

test("a plan too large to keep joins only what touches, and beyond that is not gathered", async () => {
  const spans = Array.from({ length: 20 }, (_, i) => [i * 50, i * 50 + 42]);
  // Joined across the gaps this is 992 bytes: within the budget.
  const whole = file();
  const joined = await gatherReads(spans, whole.readAt, { gap: 10, limit: 2000, budget: 992 });
  for (const [start, end] of spans) joined(start, end - start);
  assert.deepEqual(whole.reads, [[0, 992]]);
  // One byte less of budget: each stretch alone, 840 bytes in all.
  const apart = file();
  const split = await gatherReads(spans, apart.readAt, { gap: 10, limit: 2000, budget: 991 });
  for (const [start, end] of spans) assert.deepEqual(split(start, end - start), apart.bytes.subarray(start, end));
  assert.deepEqual(apart.reads, spans.map(([start, end]) => [start, end - start]));
  // Too much even so: the reader itself, untouched.
  const f = file();
  assert.equal(await gatherReads(spans, f.readAt, { gap: 10, limit: 2000, budget: 839 }), f.readAt);
});

test("stretches that make no sense are left out of the plan", async () => {
  const f = file();
  const near = await gatherReads([[10, 10], [30, 20], [-5, 8], [NaN, 50], [1.5, 9], [100, 120]], f.readAt, options);
  assert.deepEqual(near(100, 20), f.bytes.subarray(100, 120));
  assert.deepEqual(near(0, 8), f.bytes.subarray(0, 8));
  assert.deepEqual(f.reads, [[100, 20], [0, 8]]);
  assert.deepEqual((await gatherReads([], f.readAt))(5, 5), f.bytes.subarray(5, 10));
});

test("random plans read the same bytes as reading each stretch alone, in no more reads", async () => {
  let seed = 7;
  const rand = (n) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % n;
  for (let round = 0; round < 300; round++) {
    const f = file(3000);
    const spans = Array.from({ length: 1 + rand(40) }, () => {
      const start = rand(2900);
      return [start, start + 1 + rand(99)];
    });
    const near = await gatherReads(spans, f.readAt, { gap: rand(30), limit: 50 + rand(300), budget: 500 + rand(4000) });
    for (const [start, end] of spans) {
      assert.deepEqual(near(start, end - start), f.bytes.subarray(start, end));
      // Any part of a stretch is found as well.
      const from = start + rand(end - start), length = rand(end - from + 1);
      assert.deepEqual(near(from, length), f.bytes.subarray(from, from + length));
    }
    // No request costs more than the one read it would have cost alone.
    assert.ok(f.reads.length <= spans.length * 2, `${f.reads.length} reads for ${spans.length} stretches`);
  }
});

test("stretches that lie together cost one read however many they are", async () => {
  const f = file(3000);
  // 200 files of 9 bytes, each asked for with 6 bytes to spare, as entries are
  // with room for their headers: every stretch overlaps the next.
  const spans = Array.from({ length: 200 }, (_, i) => [i * 9, i * 9 + 15]);
  const near = await gatherReads(spans, f.readAt, { gap: 4, limit: 100000, budget: 100000 });
  for (const [start, end] of spans) assert.deepEqual(near(start, end - start), f.bytes.subarray(start, end));
  assert.deepEqual(f.reads, [[0, 199 * 9 + 15]]);
});
