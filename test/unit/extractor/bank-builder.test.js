import test from "node:test";
import assert from "node:assert/strict";
import { parseObject, scanBank } from "../../../extractor/bank.ts";
import {
  w, payload, base, musicNode, rules, props, rangeProps, fade, hircObject, chunk, bank,
} from "../../helpers/bank-builder.js";

test("the builder reproduces the switch-track fixture from wwise.test.js byte for byte", () => {
  // The typed-tuple payload of "curve shapes start and end on their points".
  const tuple = (...parts) => Buffer.concat(parts.map(([kind, value]) => {
    const b = Buffer.alloc({ u8: 1, u16: 2, u32: 4, f32: 4 }[kind]);
    b[{ u8: "writeUInt8", u16: "writeUInt16LE", u32: "writeUInt32LE" }[kind] ?? "writeFloatLE"](value);
    return b;
  }));
  const tf = [["u32", 0], ["u32", 4], ["u32", 0]];
  const original = tuple(
    ["u32", 77], ["u32", 0], ["u8", 0], ["u32", 0], ["u32", 0], ["u8", 0], ["u8", 0], ["u8", 0],
    ["u8", 0], ["u32", 0], ["u32", 5], ["u8", 0], ["u8", 1], ["u8", 0], ["f32", 1.5], ["u8", 0],
    ["u8", 0], ["u8", 0], ["u32", 0], ["u8", 0], ["u8", 0], ["u32", 0], ["u8", 1], ["u8", 0],
    ["u16", 0], ["u8", 1], ["u32", 300], ["u8", 2], ["u8", 1], ["u32", 301], ["u16", 1],
    ["u16", 0], ["f32", -108], ["u16", 0], ["u8", 3], ["u8", 0], ["u32", 400], ["u32", 401],
    ["u32", 2], ["u32", 401], ["u32", 402], ...tf, ["u32", 2], ["u32", 0], ...tf, ["u32", 100],
  );
  const built = payload(77,
    w().u32(0).u8(0).u32(0).u32(0).build(),
    base({
      parent: 5,
      props: [[0, 1.5]],
      states: {
        props: [[0, 0]],
        groups: [{ id: 300, sync: 2, states: [{ id: 301, props: [[0, -108]] }] }],
      },
    }),
    w().u8(3).u8(0).id(400).id(401).u32(2).id(401).id(402).raw(fade()).u32(2).u32(0)
      .raw(fade()).s32(100).build(),
  );
  assert.deepEqual(built, original);
  assert.deepEqual(parseObject(11, built, "test"), parseObject(11, original, "test"));
});

test("the builder reproduces the game-parameter action hex from music-logic.test.js", () => {
  const hex = "8da1f4310213d6f2baf300013be8030000000400010000803f000000000000000000";
  const built = payload(838115725,
    w().u16(0x1302).id(4089115350).u8(0).raw(props([[59, ["u32", 1000]]]), rangeProps())
      .u8(4).u8(0).u8(1).f32(1).f32(0).f32(0).vari(0).build(),
  );
  assert.equal(built.toString("hex"), hex);
  assert.deepEqual(parseObject(3, built, "bank"), parseObject(3, Buffer.from(hex, "hex"), "bank"));
});

test("the builder reproduces the reverse-order switch tree fixture from indexer.test.js", () => {
  const prefix = Buffer.alloc(4 + 1 + 31 + 4 + 23 + 4 + 4);
  const args = Buffer.alloc(1 + 4 + 8 + 2);
  args.writeUInt32LE(2, 1);
  args.writeUInt32LE(10, 5);
  args.writeUInt32LE(20, 9);
  const nodes = Buffer.alloc(5 * 12);
  function branch(index, key, first, count) {
    nodes.writeUInt32LE(key, index * 12);
    nodes.writeUInt16LE(first, index * 12 + 4);
    nodes.writeUInt16LE(count, index * 12 + 6);
  }
  branch(0, 0, 1, 2);
  branch(1, 11, 4, 1);
  branch(2, 12, 3, 1);
  nodes.writeUInt32LE(21, 3 * 12);
  nodes.writeUInt32LE(101, 3 * 12 + 4);
  nodes.writeUInt32LE(22, 4 * 12);
  nodes.writeUInt32LE(102, 4 * 12 + 4);
  const header = Buffer.alloc(5);
  header.writeUInt32LE(nodes.length);
  const original = Buffer.concat([prefix, args, header, nodes]);

  const node = (key, a, b, weight = 0, probability = 0) =>
    w().id(key).u16(a).u16(b).u16(weight).u16(probability).build();
  const tree = [node(0, 1, 2), node(11, 4, 1), node(12, 3, 1), node(21, 101, 0), node(22, 102, 0)];
  const built = payload(0,
    musicNode({ meter: { gridPeriod: 0, tempo: 0, beats: 0, beatValue: 0 } }),
    rules(),
    w().u8(0).u32(2).id(10).id(20).u8(0).u8(0).u32(60).u8(0).raw(...tree).build(),
  );
  assert.deepEqual(built, original);
  assert.deepEqual(parseObject(12, built, "test"), parseObject(12, original, "test"));
});

test("hircObject, chunk and bank lay out a soundbank scanBank can walk", () => {
  const event = hircObject(4, 1, w().vari(1).id(2).build());
  assert.equal(event.toString("hex"), "04" + "09000000" + "01000000" + "01" + "02000000");
  assert.equal(chunk("DATA", Buffer.from([1, 2])).toString("hex"), "44415441" + "02000000" + "0102");
  const bytes = bank({
    objects: [event, hircObject(1, 3)],
    media: [[10, Buffer.from("ab")], [11, Buffer.from("cde")]],
  });
  const chunks = [], objects = [], media = [];
  scanBank(bytes, {
    parseHierarchy: true,
    onChunk: (c) => chunks.push(c.tag),
    onObject: (type, body) => objects.push(parseObject(type, body, "b")),
    onMedia: (id, start, length) => media.push([id, bytes.toString("latin1", start, start + length)]),
  });
  assert.deepEqual(chunks, ["BKHD", "DIDX", "DATA", "HIRC"]);
  assert.deepEqual(objects, [[1, { type: "CAkEvent", bank: "b", actions: [2] }], null]);
  assert.deepEqual(media, [[10, "ab"], [11, "cde"]]);
  assert.throws(() => scanBank(bank({ version: 150 }), { parseHierarchy: true }),
    /Unsupported Wwise bank version 150/);
});

test("vari and id writers round-trip the reader's encodings", () => {
  assert.equal(w().vari(0).build().toString("hex"), "00");
  assert.equal(w().vari(127).build().toString("hex"), "7f");
  assert.equal(w().vari(128).build().toString("hex"), "8100");
  assert.equal(w().vari(300).build().toString("hex"), "822c");
  assert.equal(w().id(-1).build().toString("hex"), "ffffffff");
  assert.equal(base().length, 31);
});
