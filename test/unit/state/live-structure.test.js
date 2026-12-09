import test from "node:test";
import assert from "node:assert/strict";
import { effect } from "@preact/signals-core";
import { createLiveStructure } from "../../../src/state/live-structure.ts";

const entry = (id, extra = {}) => ({ id, name: id, state: "ahead", history: [], ...extra });
const shape = (entries, extra = {}) => ({ phase: "stopped", canUndo: false, entries, ...extra });
const runs = (read) => {
  const seen = { count: -1 };
  effect(() => void (read(), seen.count++));
  return seen;
};

test("only the parts that changed are written, in one batch", () => {
  const store = createLiveStructure();
  const phase = store.field("phase"), undo = store.field("canUndo");
  store.publish(shape([entry("a"), entry("b")]));
  const a = store.entry("a"), b = store.entry("b");
  const counts = { phase: runs(() => phase.value), undo: runs(() => undo.value), a: runs(() => a.value), b: runs(() => b.value), ids: runs(() => store.entryIds.value) };
  store.publish(shape([entry("a", { state: "current" }), entry("b")], { phase: "playing" }));
  assert.deepEqual(Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, v.count])), { phase: 1, undo: 0, a: 1, b: 0, ids: 0 });
  assert.equal(phase.value, "playing");
  assert.equal(a.value.state, "current");
  store.publish(shape([entry("a", { state: "current" }), entry("b")], { phase: "playing" }));
  assert.equal(counts.phase.count + counts.a.count, 2, "the same structure again writes nothing");
});

test("entries joining and leaving change the ids; a field read before the first publish fills in", () => {
  const store = createLiveStructure();
  const phase = store.field("phase");
  assert.equal(phase.value, undefined);
  store.publish(shape([entry("a")]));
  assert.equal(phase.value, "stopped");
  store.publish(shape([entry("a"), entry("c")]));
  assert.deepEqual(store.entryIds.value, ["a", "c"]);
  store.publish(shape([entry("c")]));
  assert.deepEqual(store.entryIds.value, ["c"]);
  assert.equal(store.entry("a"), undefined);
  assert.equal(store.published.value.entries.length, 1);
});
