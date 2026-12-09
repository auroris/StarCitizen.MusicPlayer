import test from "node:test";
import assert from "node:assert/strict";
import { prefs } from "../../../src/state/prefs.ts";
import { memoryStorage } from "../../helpers/memory-storage.js";

const throwing = {
  getItem() {
    throw new Error("SecurityError");
  },
  setItem() {
    throw new Error("QuotaExceededError");
  },
  removeItem() {
    throw new Error("SecurityError");
  },
};

test("prefs reads and writes strings and JSON through the storage", () => {
  const storage = memoryStorage({ broken: "{nope", nul: "null" });
  const p = prefs(storage);
  assert.equal(p.get("missing", "dflt"), "dflt");
  assert.equal(p.get("missing"), null);
  assert.equal(p.set("n", 5), true);
  assert.equal(storage.map.get("n"), "5");
  assert.equal(p.get("n"), "5");
  assert.equal(p.setJSON("obj", { a: [1, 2] }), true);
  assert.equal(storage.map.get("obj"), '{"a":[1,2]}');
  assert.deepEqual(p.getJSON("obj", {}), { a: [1, 2] });
  assert.deepEqual(p.getJSON("missing", { d: 1 }), { d: 1 });
  assert.deepEqual(p.getJSON("broken", []), [], "bad JSON gives the fallback");
  assert.deepEqual(p.getJSON("nul", {}), {}, "stored null gives the fallback");
  p.remove("n");
  assert.equal(p.get("n", "gone"), "gone");
});

test("prefs swallows storage errors and missing storage", () => {
  for (const storage of [throwing, null]) {
    const p = prefs(storage);
    assert.equal(p.get("k", "fallback"), "fallback");
    assert.deepEqual(p.getJSON("k", { x: 1 }), { x: 1 });
    assert.equal(p.set("k", "v"), false);
    assert.equal(p.setJSON("k", { v: 1 }), false);
    assert.doesNotThrow(() => p.remove("k"));
  }
  const cyclic = {};
  cyclic.self = cyclic;
  assert.equal(prefs(memoryStorage()).setJSON("k", cyclic), false, "unserialisable values are refused");
});

test("prefs defaults to the global localStorage when there is one", () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const storage = memoryStorage({ k: "global" });
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
  try {
    assert.equal(prefs().get("k"), "global");
  } finally {
    if (saved) Object.defineProperty(globalThis, "localStorage", saved);
    else delete globalThis.localStorage;
  }
});
