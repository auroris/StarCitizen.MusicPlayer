import test from "node:test";
import assert from "node:assert/strict";
import { createAudioCache } from "../desktop/audio-cache.cjs";

test("a cache hit refreshes recency and a large insertion evicts enough recordings", () => {
  const cache = createAudioCache(6);
  const bytes = Buffer.alloc(2);
  for (const key of ["a", "b", "c"]) cache.add(key, bytes);
  assert.equal(cache.get("a"), bytes);
  cache.add("d", Buffer.alloc(4));
  assert.equal(cache.get("b"), undefined);
  assert.equal(cache.get("c"), undefined);
  assert.equal(cache.get("a"), bytes);
  assert.equal(cache.get("d").length, 4);
});

test("duplicate and oversized inserts preserve contents and clearing restores the full budget", () => {
  const cache = createAudioCache(3);
  const first = Buffer.alloc(1);
  cache.add("a", first);
  cache.add("a", Buffer.alloc(3));
  cache.add("b", Buffer.alloc(2));
  cache.add("large", Buffer.alloc(4));
  assert.equal(cache.get("a"), first);
  assert.equal(cache.get("b").length, 2);
  assert.equal(cache.get("large"), undefined);
  cache.clear();
  assert.equal(cache.get("a"), undefined);
  assert.equal(cache.get("b"), undefined);
  cache.add("full", Buffer.alloc(3));
  assert.equal(cache.get("full").length, 3);
});
