import test from "node:test";
import assert from "node:assert/strict";
import { musicRecords } from "../../../extractor/datacore.ts";

const TYPES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 10, 13, 15, 272, 528, 784];
const SIZES = [1, 1, 2, 4, 8, 1, 2, 4, 8, 4, 8, 16, 4, 4, 4, 8, 8, 20];
const POOL_ORDER = [2, 3, 4, 5, 6, 7, 8, 9, 1, 11, 12, 14, 10, 13, 15, 272, 528, 784];

// Builds a DataCore with 32-byte records. Strings are given as text and placed
// in the names pool (struct, property and record names) or the values pool.
function dataCore({ structs, records = [], maps = [], pools = {}, values = [], data = Buffer.alloc(0) }) {
  const names = [], vals = [];
  const add = (list, s) => {
    if (!list.includes(s)) list.push(s);
    return list.slice(0, list.indexOf(s)).reduce((n, x) => n + Buffer.byteLength(x) + 1, 0);
  };
  const name = (s) => add(names, s), value = (s) => add(vals, s);
  values.forEach(value);
  const props = structs.flatMap((s) => s.props ?? []);
  const structBuf = Buffer.alloc(16 * structs.length);
  let first = 0;
  structs.forEach((s, i) => {
    structBuf.writeUInt32LE(name(s.name), 16 * i);
    structBuf.writeInt32LE(s.parent ?? -1, 16 * i + 4);
    structBuf.writeUInt16LE((s.props ?? []).length, 16 * i + 8);
    structBuf.writeUInt16LE(first, 16 * i + 10);
    first += (s.props ?? []).length;
  });
  const propBuf = Buffer.alloc(12 * props.length);
  props.forEach((f, i) => {
    propBuf.writeUInt32LE(name(f.name), 12 * i);
    propBuf.writeUInt16LE(f.index ?? 0, 12 * i + 4);
    propBuf.writeUInt16LE(f.type, 12 * i + 6);
    propBuf.writeUInt16LE(f.array ? 1 : 0, 12 * i + 8);
  });
  const mapBuf = Buffer.alloc(8 * maps.length);
  maps.forEach((m, i) => {
    mapBuf.writeUInt32LE(m.count, 8 * i);
    mapBuf.writeUInt32LE(m.type, 8 * i + 4);
  });
  const recordBuf = Buffer.alloc(32 * records.length);
  records.forEach((r, i) => {
    const p = 32 * i;
    recordBuf.writeUInt32LE(name(r.name), p);
    recordBuf.writeUInt32LE(value(r.source), p + 4);
    recordBuf.writeUInt32LE(r.type, p + 8);
    recordBuf.fill(i + 1, p + 12, p + 28);
    recordBuf.writeUInt16LE(r.k ?? 0, p + 28);
    recordBuf.writeUInt16LE(r.width, p + 30);
  });
  const header = Buffer.alloc(120);
  header.writeUInt32LE(structs.length, 16);
  header.writeUInt32LE(props.length, 20);
  header.writeUInt32LE(maps.length, 28);
  header.writeUInt32LE(records.length, 32);
  for (const t of POOL_ORDER)
    header.writeUInt32LE((pools[t]?.length ?? 0) / SIZES[TYPES.indexOf(t)], 4 * (9 + TYPES.indexOf(t)));
  const valueBuf = Buffer.from(vals.map((s) => s + "\0").join(""));
  const nameBuf = Buffer.from(names.map((s) => s + "\0").join(""));
  header.writeUInt32LE(valueBuf.length, 28 * 4);
  header.writeUInt32LE(nameBuf.length, 29 * 4);
  return {
    buffer: Buffer.concat([
      header, structBuf, propBuf, mapBuf, recordBuf,
      ...POOL_ORDER.map((t) => pools[t] ?? Buffer.alloc(0)),
      valueBuf, nameBuf, data,
    ]),
    value,
  };
}

const u32s = (...v) => {
  const b = Buffer.alloc(4 * v.length);
  v.forEach((x, i) => b.writeUInt32LE(x, 4 * i));
  return b;
};
const music = { name: "Cue", source: "libs/music/cue.xml" };

test("musicRecords decodes a well-formed record with scalar and array fields", () => {
  const { buffer } = dataCore({
    structs: [{ name: "A", props: [{ name: "v", type: 8 }, { name: "list", type: 8, array: true }] }],
    records: [{ ...music, type: 0, width: 12 }],
    maps: [{ count: 1, type: 0 }],
    pools: { 8: u32s(5, 6, 7) },
    data: u32s(9, 2, 1),
  });
  const [r] = musicRecords(buffer);
  assert.equal(r.name, "Cue");
  assert.equal(r.source, "libs/music/cue.xml");
  assert.deepEqual({ ...r.fields }, { $type: "A", v: 9, list: [6, 7] });
});

test("musicRecords accepts a record header width wider than the structure's fields", () => {
  const { buffer } = dataCore({
    structs: [{ name: "A", props: [{ name: "v", type: 8 }] }],
    records: [{ ...music, type: 0, k: 1, width: 8 }],
    maps: [{ count: 2, type: 0 }],
    data: u32s(1, 0, 2, 0),
  });
  assert.equal(musicRecords(buffer)[0].fields.v, 2);
});

test("musicRecords rejects a record header width smaller than the structure's fields", () => {
  // Two fields need 5 bytes, but the header claims 4: the bool would be read past the buffer.
  const { buffer } = dataCore({
    structs: [{ name: "A", props: [{ name: "v", type: 8 }, { name: "f", type: 1 }] }],
    records: [{ ...music, type: 0, width: 4 }],
    maps: [{ count: 1, type: 0 }],
    data: u32s(9),
  });
  assert.throws(() => musicRecords(buffer), /Invalid DataCore structure width/);
});

test("musicRecords rejects a record header width that lets fields spill into the next instance", () => {
  const { buffer } = dataCore({
    structs: [{ name: "A", props: [{ name: "v", type: 8 }, { name: "w", type: 8 }] }],
    records: [{ ...music, type: 0, width: 4 }],
    maps: [{ count: 2, type: 0 }],
    data: u32s(1, 2),
  });
  assert.throws(() => musicRecords(buffer), /Invalid DataCore structure width/);
});

test("musicRecords rejects a record instance index past its structure's instance count", () => {
  // Record points at A[1], but A has one instance; the bytes after it belong to B.
  const { buffer } = dataCore({
    structs: [{ name: "A", props: [{ name: "v", type: 8 }] }, { name: "B", props: [{ name: "x", type: 8 }] }],
    records: [{ ...music, type: 0, k: 1, width: 4 }],
    maps: [{ count: 1, type: 0 }, { count: 1, type: 1 }],
    data: u32s(1, 2),
  });
  assert.throws(() => musicRecords(buffer), /Invalid DataCore record/);
});

test("musicRecords rejects a record whose structure index is past the structure table", () => {
  for (const type of [3, 1000]) {
    const { buffer } = dataCore({
      structs: [{ name: "A", props: [{ name: "v", type: 8 }] }],
      records: [{ ...music, type, width: 4 }],
      maps: [{ count: 1, type }],
      data: u32s(1),
    });
    assert.throws(() => musicRecords(buffer), /Invalid DataCore structure/);
  }
});

test("musicRecords rejects string offsets that leave their pool", () => {
  // A value-pool offset that runs into the names pool.
  const strings = dataCore({
    structs: [{ name: "A", props: [{ name: "s", type: 10 }] }],
    records: [{ ...music, type: 0, width: 4 }],
    maps: [{ count: 1, type: 0 }],
    values: ["libs/music/cue.xml"],
    data: u32s(19),
  });
  assert.throws(() => musicRecords(strings.buffer), /Invalid DataCore string/);
  // A name-pool string with no terminator before the instance data.
  const names = dataCore({
    structs: [{ name: "A", props: [{ name: "v", type: 8 }] }],
    records: [{ ...music, type: 0, width: 4 }],
    maps: [{ count: 1, type: 0 }],
    data: u32s(0x00414141),
  });
  const b = names.buffer;
  b[b.length - 5] = 0x41; // drop the record name's terminator
  assert.throws(() => musicRecords(b), /Invalid DataCore string/);
});
