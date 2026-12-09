import test from "node:test";
import assert from "node:assert/strict";
import { copySync, hostSync, sameSync, timedGlides } from "../../../src/music-logic/session/sync.ts";

test("copySync copies groups and parameters only, filling in missing ones", () => {
  const sync = { groups: { G: "A" }, parameters: { P: 1 }, glides: { P: {} } };
  const copy = copySync(sync);
  assert.deepEqual(copy, { groups: { G: "A" }, parameters: { P: 1 } });
  copy.groups.G = "B";
  assert.equal(sync.groups.G, "A", "a copy, not the same dictionaries");
  assert.deepEqual(copySync(undefined), { groups: {}, parameters: {} });
  assert.deepEqual(copySync({ groups: { G: "A" } }), { groups: { G: "A" }, parameters: {} });
});

test("sameSync compares values in any key order and ignores glides", () => {
  const a = { groups: { G: "A", H: "B" }, parameters: { P: 1, Q: 2 } };
  for (const [b, same, why] of [
    [{ groups: { H: "B", G: "A" }, parameters: { Q: 2, P: 1 } }, true, "keys in another order"],
    [{ ...a, glides: { P: { from: 0, to: 1, start: 0, end: 10 } } }, true, "a parameter still gliding"],
    [{ groups: { G: "A", H: "B" }, parameters: { P: 1 } }, false, "a parameter missing"],
    [{ groups: { G: "A", H: "C" }, parameters: { P: 1, Q: 2 } }, false, "a group on another state"],
    [{ groups: { G: "A", H: "B" }, parameters: { P: 1, Q: 2, R: 0 } }, false, "an extra parameter"],
    [{ groups: { G: "A", H: "B" }, parameters: { P: 1, Q: "2" } }, false, "a value of another type"],
    [{ groups: { G: "A", H: "B" }, parameters: { P: 1, Q: 2, R: undefined } }, true, "an undefined value counts as missing"],
  ])
    assert.equal(sameSync(a, b), same, why);
  assert.ok(sameSync(undefined, { groups: {}, parameters: {} }), "nothing is the empty sync");
  assert.ok(!sameSync({ groups: { G: "A" } }, { parameters: { G: "A" } }), "groups and parameters are kept apart");
});

test("hostSync moves glide times by k samples and leaves syncs without glides alone", () => {
  const glide = { from: 0, to: 100, start: 1000, end: 3000, curve: "Linear" };
  const sync = { groups: { G: "A" }, parameters: { P: 100 }, glides: { P: glide } };
  const moved = hostSync(sync, -500);
  assert.deepEqual(moved, { groups: { G: "A" }, parameters: { P: 100 }, glides: { P: { ...glide, start: 500, end: 2500 } } });
  assert.equal(sync.glides.P.start, 1000, "the original is untouched");
  const plain = { groups: {}, parameters: {} };
  assert.equal(hostSync(plain, 10), plain);
  assert.equal(hostSync(undefined, 10), undefined);
});

test("timedGlides maps glide times through any function", () => {
  const sync = { groups: {}, parameters: {}, glides: { P: { start: 48000, end: 96000 } } };
  assert.deepEqual(timedGlides(sync, (t) => 0.5 + t / 48000).glides.P, { start: 1.5, end: 2.5 });
});
