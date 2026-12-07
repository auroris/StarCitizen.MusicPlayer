import test from "node:test";
import assert from "node:assert/strict";
import { Reader, floating, singleton, append, group } from "../extractor/bank-reader.js";
import { w } from "./helpers/bank-builder.js";

test("the reader reads little-endian primitives and maps the all-ones id to -1", () => {
  const r = new Reader(w().u8(7).u16(0x1234).u32(0xdeadbeef).f32(1.5).d64(-2).id(-1).id(42).build());
  assert.equal(r.u8(), 7);
  assert.equal(r.u16(), 0x1234);
  assert.equal(r.u32(), 0xdeadbeef);
  assert.equal(r.f32(), "1.5");
  assert.equal(r.d64(), "-2.0");
  assert.equal(r.id(), "-1");
  assert.equal(r.id(), "42");
  assert.equal(r.pos, r.bytes.length);
});

test("vari reads big-endian 7-bit groups and rejects overlong or oversized values", () => {
  const read = (hex) => new Reader(Buffer.from(hex, "hex")).vari();
  assert.equal(read("00"), 0);
  assert.equal(read("7f"), 127);
  assert.equal(read("8100"), 128);
  assert.equal(read("822c"), 300);
  assert.equal(read("8fffffff7f"), 0xffffffff);
  assert.throws(() => read("9080808000"), /Invalid variable-length bank integer/);
  assert.throws(() => read("808080808000"), /Invalid variable-length bank integer/);
  assert.throws(() => read("80"), RangeError);
});

test("strings end at a zero byte and must be terminated", () => {
  const r = new Reader(Buffer.from("Entry\0Exit"));
  assert.equal(r.str(), "Entry");
  assert.equal(r.pos, 6);
  assert.throws(() => r.str(), /Unterminated bank string/);
});

test("skip and list refuse to run past the object", () => {
  const r = new Reader(Buffer.alloc(4));
  r.skip(4);
  assert.throws(() => r.skip(1), /Truncated HIRC object/);
  assert.equal(r.pos, 5);
  const l = new Reader(Buffer.alloc(3));
  assert.deepEqual(l.list(3, (i) => i), [0, 1, 2]);
  assert.throws(() => l.list(4, () => 0), /Invalid bank list length 4/);
  assert.throws(() => new Reader(Buffer.alloc(3)).u32(), RangeError);
});

test("fields reads a layout into decimal text, labelling enum fields", () => {
  const r = new Reader(w().u32(5).s32(-2).s16(-3).u8(2).u32(99).id(-1).vari(300).f32(0.5).build());
  const out = r.fields(
    "plain neg:s32 short:s16 sync:u8:AkSyncType curve:u32:AkCurveInterpolation rs:id:RSType param:vari:AkRTPC_ParameterID f:f32",
  );
  assert.deepEqual(out, {
    plain: "5",
    neg: "-2",
    short: "-3",
    sync: { value: "2", label: "NextBar" },
    curve: { value: "99", label: "?" },
    rs: { value: "-1", label: "None" },
    param: { value: "300", label: "?" },
    f: "0.5",
  });
  assert.deepEqual(Object.keys(out), ["plain", "neg", "short", "sync", "curve", "rs", "param", "f"]);
});

test("floating keeps the catalog's decimal text form", () => {
  assert.equal(floating(0), "0.0");
  assert.equal(floating(-0), "-0.0");
  assert.equal(floating(120), "120.0");
  assert.equal(floating(1e16), "10000000000000000");
  assert.equal(floating(0.5), "0.5");
  assert.equal(floating(0.00001), "1e-05");
  assert.equal(floating(-2.5e-7), "-2.5e-07");
  assert.equal(floating(1.5e-20), "1.5e-20");
  assert.equal(floating(Math.fround(0.1)), "0.10000000149011612");
});

test("group and append collapse single items and accumulate repeated keys", () => {
  assert.equal(singleton([1]), 1);
  assert.deepEqual(singleton([1, 2]), [1, 2]);
  const n = {};
  group(n, "k", "A", []);
  assert.deepEqual(n, {});
  group(n, "k", "A", [1]);
  assert.deepEqual(n, { k: { A: 1 } });
  group(n, "k", "B", [2, 3]);
  append(n, "k", [4]);
  assert.deepEqual(n, { k: [{ A: 1 }, { B: [2, 3] }, 4] });
});
