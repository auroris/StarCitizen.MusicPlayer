import test from "node:test";
import assert from "node:assert/strict";
import { rule } from "../../helpers/music-fixtures.js";
import { ids, setup } from "../../helpers/music-session-setup.js";

// Found by the desktop smoke test: a piece entered at the same time as the
// source (Wwise's "same time" entry) has its origin back where the source
// began, long before it is heard. Seeking into the earlier piece there made
// the later one current.
test("a piece entered at the source's position is current only once it is heard", async () => {
  const { c, run } = await setup((w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = rule("PB", "NextBar", { entry: "SameTime" })));
  run(3.2);
  c.setCondition("G", "B");
  run(7);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  const [a, b] = c.entries;
  assert.ok(b.origin < b.enteredAt, "b1 starts part-way in");
  await c.pause();
  c.seek(0, 2);
  assert.equal(c.at().index, 0);
  assert.deepEqual(c.snapshot().entries.map((e) => e.state), ["current", "ahead"]);
  assert.equal(c.snapshot().current.position, 2);
  c.seek(1, (b.enteredAt - b.origin) / 48000 + 1);
  assert.equal(c.at().index, 1);
  assert.ok(a.origin <= b.origin);
});
