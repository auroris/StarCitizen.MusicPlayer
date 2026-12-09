import test from "node:test";
import assert from "node:assert/strict";
import { deskModel, stripClass } from "./model.ts";

const draft = (custom: boolean) => ({ custom, levels: { 1: -3 }, takes: {}, mutes: [2], master: -1 });

test("a strip per layer and the master; the game's mix shows authored levels and no mutes or solos", () => {
  const strips = deskModel([1, 2], draft(false), new Set([1]), { 2: 7 }, (id) => -id, (i) => (i ? [6, 7] : [5]));
  assert.deepEqual(strips.map((s) => [s.label, s.id, s.level, s.muted, s.solo, s.manual, s.activeTake]), [
    ["L1", 1, -1, false, false, true, 5],
    ["L2", 2, -2, false, false, false, 7],
    ["Master", null, 0, false, false, false, undefined],
  ]);
});

test("the listener's mix shows their levels, mutes and solos", () => {
  const strips = deskModel([1, 2], draft(true), new Set([1]), {}, (id) => -id, () => []);
  assert.deepEqual(strips.map((s) => [s.level, s.muted, s.solo]), [[-3, false, true], [-2, true, false], [-1, false, false]]);
  assert.equal(stripClass(strips[0]), "strip is-solo");
  assert.equal(stripClass(strips[1]), "strip is-muted");
  assert.equal(stripClass(strips[2]), "strip master");
});
