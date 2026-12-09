// The view's structural part (session/view.ts structure()) holds still while
// only time passes, so the Music Logic view is not drawn again for nothing;
// what moves is in moving(). It changes when something happens with time:
// an entry ends and the next begins, a held change lands.
import test from "node:test";
import assert from "node:assert/strict";
import { structure, moving, snapshot } from "../../../src/music-logic/session/view.ts";
import { setup } from "../../helpers/music-session-setup.js";
import { rule } from "../../helpers/music-fixtures.js";

const immediate = (w) => w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(rule("PR", "Immediate"), rule("PA", "Immediate"));

const shape = (c) => JSON.stringify(structure(c));

test("while only time passes, the structure stays the same and the positions move", async () => {
  const { c, host, run } = await setup();
  run(0.5);
  const before = shape(c), start = moving(c, []);
  for (let t = 0.6; t < 3; t += 0.05) {
    run(Math.round(t * 100) / 100);
    assert.equal(shape(c), before, "at " + host.t + " s");
  }
  const now = moving(c, []);
  assert.ok(now.current > start.current, "the playhead moved");
  assert.ok(now.timeline > start.timeline);
  assert.equal(now.entries[c.entries[0].id], now.current);
});

test("an entry ending and the next beginning change the structure", async () => {
  const { c, run } = await setup();
  run(1);
  const before = structure(c);
  run(10);
  const after = structure(c);
  assert.ok(after.entries.length > before.entries.length, "a new entry");
  assert.notEqual(after.entries[0].state, before.entries[0].state);
});

test("a held change landing changes the structure, and nothing before it does", async () => {
  const { c, run } = await setup(immediate);
  c.setInputTiming("bar");
  run(1.5);
  c.setCondition("G", "R");
  const waiting = shape(c);
  assert.ok(structure(c).conditions.find((x) => x.id === "G").waiting, "held back for a1's next bar, at 3 s");
  for (const t of [1.7, 2.2, 2.9]) {
    run(t);
    assert.equal(shape(c), waiting, "still held at " + t + " s");
  }
  run(4);
  assert.equal(structure(c).conditions.find((x) => x.id === "G").waiting, false, "landed");
  assert.notEqual(shape(c), waiting);
});

test("the snapshot is the structure with the moving values in place", async () => {
  const { c, run } = await setup();
  run(2);
  const whole = snapshot(c), shapeNow = structure(c), now = moving(c, shapeNow.parameters.map((p) => p.id));
  assert.equal(whole.current.position, now.current);
  assert.equal(whole.timeline.position, now.timeline);
  assert.deepEqual(whole.entries.map((e) => e.position), c.entries.map((e) => now.entries[e.id]));
  const { position: _, ...rest } = whole.current;
  assert.deepEqual(rest, shapeNow.current);
});
