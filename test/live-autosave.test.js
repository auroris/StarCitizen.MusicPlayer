import test from "node:test";
import assert from "node:assert/strict";
import { createAutosave } from "../public/live-autosave.js";
import { MusicSession } from "../public/music-session.js";
import { world } from "./helpers/music-fixtures.js";
import { FakeHost } from "./helpers/music-session-host.js";
import { EVENTS, ids, near, setup } from "./helpers/music-session-setup.js";

class Storage {
  items = new Map();
  writes = 0;
  getItem(k) {
    return this.items.get(k) ?? null;
  }
  setItem(k, v) {
    this.writes++;
    this.items.set(k, v);
  }
  removeItem(k) {
    this.writes++;
    this.items.delete(k);
  }
}
const fresh = () => new MusicSession({ host: new FakeHost(), ...world(), events: EVENTS, random: () => 0 });

test("a session is kept and comes back paused where it was left", async () => {
  const storage = new Storage(),
    save = createAutosave(storage, "LIVE/1");
  const { c, run } = await setup();
  run(1.5);
  c.choose(0, "G=B");
  run(5);
  save.save(c);
  const again = fresh();
  assert.equal(createAutosave(storage, "LIVE/1").restore(again), true);
  assert.deepEqual(ids(again), ["a1", "b1"]);
  assert.equal(again.phase, "paused");
  const at = again.snapshot().current;
  assert.equal(at.index, 1);
  near(at.position, c.snapshot().current.position, "the same place", 0.01);
  assert.equal(again.snapshot().canUndo, false, "restoring is not something to undo");
});

test("nothing is written while nothing has changed, and a reset clears what was kept", async () => {
  const storage = new Storage(),
    save = createAutosave(storage, "LIVE/1");
  const { c, run } = await setup();
  run(2);
  await c.pause();
  save.save(c);
  save.save(c);
  assert.equal(storage.writes, 1);
  c.reset();
  save.save(c);
  assert.equal(storage.items.size, 0);
  assert.equal(createAutosave(storage, "LIVE/1").restore(fresh()), false);
});

test("what the music depends on changing is no change to the log: nothing is written for it", async () => {
  const storage = new Storage(),
    save = createAutosave(storage, "LIVE/1");
  const { c, run } = await setup();
  run(1.5);
  c.choose(0, "G=B");
  await c.pause();
  save.save(c);
  const writes = storage.writes,
    required = c.record.required.bind(c.record);
  c.record.required = (marks) => required(marks).map((x) => ({ ...x, as: x.as === "open" ? "locked" : "open" }));
  save.save(c);
  assert.equal(storage.writes, writes);
});

test("each catalog keeps its own session, and one that no longer fits is dropped", async () => {
  const storage = new Storage();
  const { c, run } = await setup();
  run(2);
  createAutosave(storage, "LIVE/1").save(c);
  assert.equal(createAutosave(storage, "PTU/2").restore(fresh()), false, "another version's session is not offered");
  assert.equal(storage.items.size, 1, "nor disturbed");
  storage.setItem("sc-music.session:LIVE/1", JSON.stringify({ at: { index: 0, seconds: 0 }, log: '{"version":2,"nonsense":true}' }));
  const s = fresh();
  assert.equal(createAutosave(storage, "LIVE/1").restore(s), false);
  assert.equal(s.phase, "setup");
  assert.equal(storage.items.size, 0);
  storage.setItem("sc-music.session:LIVE/1", "not json");
  assert.equal(createAutosave(storage, "LIVE/1").restore(fresh()), false);
});

test("playhead-only saves restore the later position and retain the original log", async () => {
  const storage = new Storage(), save = createAutosave(storage, "LIVE/1");
  const { c, run } = await setup();
  run(1);
  save.save(c);
  const key = "sc-music.session:LIVE/1";
  const baseline = storage.getItem(key);
  run(2);
  save.save(c);
  assert.equal(storage.getItem(key), baseline);
  const again = fresh();
  assert.ok(createAutosave(storage, "LIVE/1").restore(again));
  near(again.at().seconds, c.at().seconds, "restored playhead", 0.01);
  assert.equal(again.head, c.head);
  const legacy = JSON.parse(baseline);
  storage.removeItem("sc-music.position:LIVE/1");
  storage.setItem(key, JSON.stringify({ at: legacy.at, log: JSON.stringify(legacy.log) }));
  assert.ok(createAutosave(storage, "LIVE/1").restore(again));
  near(again.at().seconds, legacy.at.seconds, "legacy playhead", 0.01);
});

test("storage that refuses writes is no more than a session not kept", async () => {
  const { c, run } = await setup();
  run(1);
  const full = { getItem: () => null, setItem: () => { throw Error("quota"); }, removeItem: () => { throw Error("quota"); } };
  assert.doesNotThrow(() => createAutosave(full, "LIVE/1").save(c));
});
