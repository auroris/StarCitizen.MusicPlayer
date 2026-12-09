import test from "node:test";
import assert from "node:assert/strict";
import { ids, setup } from "../../helpers/music-session-setup.js";

// The newest pick wins: another opening of a playlist the music is already
// planned to move to replaces the one picked first.
test("picking another opening of a planned playlist replaces the first, and replays", async () => {
  const { c, run } = await setup();
  run(1);
  const openings = () => c.entries[0].options.map((o) => o.id).filter((id) => id.startsWith("G=R/"));
  const planned = () => c.timeline.engine.lanes().find((l) => l.root === c.musicRoot)?.pending;
  assert.deepEqual(openings().sort(), ["G=R/r1", "G=R/r2", "G=R/r3"]);
  c.pick(0, "G=R/r2");
  run(1.2);
  assert.deepEqual(openings(), ["G=R/r2", "G=R/r1", "G=R/r3"], "the way taken first, then the openings that can replace it");
  c.pick(0, "G=R/r3");
  run(1.4);
  assert.deepEqual(openings(), ["G=R/r3", "G=R/r1", "G=R/r2"], "the newest pick is the way taken");
  // Once the move is committed the opening is settled.
  let t = 1.4;
  while (planned() && t < 60) run((t = Math.round((t + 0.1) * 10) / 10));
  assert.equal(planned(), null);
  assert.equal(c.entries.length, 1, "committed before the new piece enters");
  assert.deepEqual(openings(), ["G=R/r3"]);
  run(t + 30);
  assert.equal(c.entries[1].segmentId, "r3");
  const sequence = ids(c);
  const replay = await setup();
  replay.c.loadLog(c.saveLog());
  assert.deepEqual(ids(replay.c), sequence);
});

test("going back before the move is made takes the other openings off again", async () => {
  const { c, run } = await setup();
  run(1);
  const openings = () => c.entries[0].options.map((o) => o.id).filter((id) => id.startsWith("G=R/"));
  c.pick(0, "G=R/r2");
  run(1.2);
  assert.equal(openings().length, 3);
  c.pick(0, "G=A");
  run(1.4);
  // Back on A, the playlist's openings are ordinary ways on again.
  assert.deepEqual(openings().sort(), ["G=R/r1", "G=R/r2", "G=R/r3"]);
  assert.equal(c.entries[0].siblings, false);
});
