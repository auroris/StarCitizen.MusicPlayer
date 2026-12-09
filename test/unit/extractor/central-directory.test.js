import test from "node:test";
import assert from "node:assert/strict";
import { parseCentralDirectory, unsafeArchivePath } from "../../../extractor/central-directory.ts";

function record(name, { method = 0, crc = 0, size = 1, packed = 1, header = 0, extra = Buffer.alloc(0), comment = "" } = {}) {
  const bytes = Buffer.alloc(46);
  bytes.writeUInt32LE(0x02014b50);
  bytes.writeUInt16LE(method, 10);
  bytes.writeUInt32LE(crc, 16);
  bytes.writeUInt32LE(packed, 20);
  bytes.writeUInt32LE(size, 24);
  const nameBytes = Buffer.from(name);
  bytes.writeUInt16LE(nameBytes.length, 28);
  bytes.writeUInt16LE(extra.length, 30);
  bytes.writeUInt16LE(Buffer.byteLength(comment), 32);
  bytes.writeUInt32LE(header, 42);
  return Buffer.concat([bytes, nameBytes, extra, Buffer.from(comment)]);
}

test("records become entries keyed by normalized names, skipping folders", () => {
  const dir = Buffer.concat([
    record("Data\\Sounds\\a.bnk", { method: 100, crc: 0xabcdef01, size: 9, packed: 4, header: 77, comment: "note" }),
    record("Data/Sounds/"),
    record("Data/b.xml"),
  ]);
  const files = parseCentralDirectory(dir);
  assert.deepEqual([...files.keys()], ["Data/Sounds/a.bnk", "Data/b.xml"]);
  assert.deepEqual(files.get("Data/Sounds/a.bnk"), {
    size: 9, packed: 4, header: 77, encrypted: false, method: 100, crc: 0xabcdef01,
  });
  assert.equal(parseCentralDirectory(Buffer.alloc(0)).size, 0);
});

test("the filter sees normalized names and filtered-out unsafe names are ignored", () => {
  const seen = [];
  const dir = Buffer.concat([record("a\\keep.bnk"), record("../skip.txt")]);
  const files = parseCentralDirectory(dir, (name) => (seen.push(name), name.endsWith(".bnk")));
  assert.deepEqual(seen, ["a/keep.bnk", "../skip.txt"]);
  assert.deepEqual([...files.keys()], ["a/keep.bnk"]);
});

test("names that could escape the destination are rejected", () => {
  for (const name of ["/abs.bnk", "\\abs.bnk", "C:/x.bnk", "a:b.bnk", "a/../b.bnk", "..\\b.bnk", "a/./b.bnk", "."])
    assert.throws(() => parseCentralDirectory(record(name)), /Invalid archive path/, name);
  assert.equal(unsafeArchivePath("a/..b/c..d/e.bnk"), false);
  assert.equal(unsafeArchivePath("a/b/.."), true);
});

test("truncated or foreign records fail the directory", () => {
  const good = record("a.bnk", { comment: "xyz" });
  assert.throws(() => parseCentralDirectory(good.subarray(0, 45)), /Truncated archive directory/);
  assert.throws(() => parseCentralDirectory(good.subarray(0, good.length - 1)), /Truncated archive directory/);
  const foreign = Buffer.from(good);
  foreign.writeUInt32LE(0x04034b50);
  assert.throws(() => parseCentralDirectory(foreign), /Invalid central directory entry/);
  assert.throws(() => parseCentralDirectory(Buffer.concat([good, Buffer.alloc(3)])), /Truncated archive directory/);
});

test("ZIP64 extra fields supply sizes and offsets that overflow 32 bits", () => {
  const zip64 = Buffer.alloc(28);
  zip64.writeUInt16LE(1);
  zip64.writeUInt16LE(24, 2);
  zip64.writeBigUInt64LE(2n ** 33n, 4);
  zip64.writeBigUInt64LE(5n, 12);
  zip64.writeBigUInt64LE(2n ** 40n, 20);
  const max = 0xffffffff;
  const files = parseCentralDirectory(record("big.wem", { size: max, packed: max, header: max, extra: zip64 }));
  assert.deepEqual(files.get("big.wem"), {
    size: 2 ** 33, packed: 5, header: 2 ** 40, encrypted: false, method: 0, crc: 0,
  });
  assert.throws(() => parseCentralDirectory(record("big.wem", { size: max })), /Incomplete ZIP64 field/);
});

test("the production filters never keep an empty archive name", async () => {
  const { musicPath } = await import("../../../extractor/archive.ts");
  const { archiveFilter } = await import("../../../extractor/cli-options.ts");
  const dir = Buffer.concat([record(""), record("Data/music.bnk")]);
  for (const filter of [musicPath, archiveFilter(true), archiveFilter(false)])
    assert.deepEqual([...parseCentralDirectory(dir, filter).keys()], ["Data/music.bnk"]);
});

test("an entry is a view of its record: made when asked for, its fields read when asked for, one for each record", async () => {
  const { entryView } = await import("../../../extractor/p4k-entry.ts");
  const { entryMetadataAt } = await import("../../helpers/entry-metadata.js");
  const { RECORDINGS, musicPath } = await import("../../../extractor/archive-entry.ts");
  const dir = Buffer.concat([
    record("Data\\Sounds\\wwise\\a.bnk", { method: 100, crc: 0xabcdef01, size: 9, packed: 4, header: 77 }),
    record("Data\\Sounds\\wwise\\Media\\12.wem", { crc: 5, size: 3, packed: 3, header: 900 }),
  ]);
  const plain = (p) => {
    const x = p + 46 + dir.readUInt16LE(p + 28);
    return { ...entryMetadataAt(dir, p, dir, x, x + dir.readUInt16LE(p + 30)), method: dir.readUInt16LE(p + 10), crc: dir.readUInt32LE(p + 16) };
  };
  // As the plain object it stands for, to every way of looking at it.
  const view = entryView(dir, 0);
  assert.deepEqual(Object.keys(view), ["size", "packed", "header", "encrypted", "method", "crc"]);
  assert.equal(JSON.stringify(view), JSON.stringify(plain(0)));
  assert.deepEqual({ ...view }, plain(0));
  assert.deepEqual(view, plain(0));
  // Nothing is read until asked for: a field changed in the record before
  // then is seen, and one asked for before is kept.
  const late = entryView(dir, 0);
  assert.equal(late.crc, 0xabcdef01);
  dir.writeUInt32LE(0x11, 16);
  dir.writeUInt32LE(8, 24);
  assert.equal(late.crc, 0xabcdef01, "kept once read");
  assert.equal(late.size, 8, "read when first asked for");
  // One for each record, however it is asked for.
  for (const files of [parseCentralDirectory(dir, musicPath, RECORDINGS), parseCentralDirectory(dir, musicPath)])
    for (const name of files.keys()) {
      assert.equal(files.get(name), files.get(name), name);
      assert.equal([...files.entries()].find(([n]) => n === name)[1], files.get(name), name);
    }
});
