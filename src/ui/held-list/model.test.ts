import test from "node:test";
import assert from "node:assert/strict";
import { heldRows } from "./model.ts";

const key = (x: { id: string }) => x.id;
const ids = (rows: { key: string; gone: boolean }[]) => rows.map((r) => r.key + (r.gone ? " (gone)" : ""));

test("not held, the rows are the items in order", () => {
  const before = heldRows([], [{ id: "a" }, { id: "b" }], key, false);
  assert.deepEqual(ids(heldRows(before, [{ id: "c" }, { id: "a" }], key, false)), ["c", "a"]);
});

test("held, rows keep their places, new items go last and those that went stay, gone", () => {
  const before = heldRows([], [{ id: "a", v: 1 }, { id: "b", v: 1 }, { id: "c", v: 1 }], key, false);
  const rows = heldRows(before, [{ id: "d", v: 1 }, { id: "c", v: 2 }, { id: "a", v: 2 }], key, true);
  assert.deepEqual(ids(rows), ["a", "b (gone)", "c", "d"]);
  assert.equal(rows[0].item.v, 2, "a row still there takes its new value");
  assert.equal(rows[1].item.v, 1, "a row that went keeps its last value");
  assert.deepEqual(ids(heldRows(rows, [{ id: "b" }, { id: "d" }], key, true)), ["a (gone)", "b", "c (gone)", "d"], "a gone item that comes back is shown again");
  assert.deepEqual(ids(heldRows(rows, [{ id: "d" }, { id: "c" }], key, false)), ["d", "c"], "once let go, the list sorts itself out");
});

test("a changed signature makes a row afresh, but not while held", () => {
  const sig = (x: { id: string; v: number }) => String(x.v);
  const before = heldRows([], [{ id: "a", v: 1 }], key, false, sig);
  assert.equal(heldRows(before, [{ id: "a", v: 2 }], key, true, sig)[0].build, "1");
  assert.equal(heldRows(before, [{ id: "a", v: 2 }], key, false, sig)[0].build, "2");
});
