import test from "node:test";
import assert from "node:assert/strict";
import { createAutosave } from "../../../src/state/live-autosave.ts";
import { MusicSession } from "../../../src/music-logic/session/session.ts";
import { world } from "../../helpers/music-fixtures.js";
import { FakeHost } from "../../helpers/music-session-host.js";
import { EVENTS, finishWorld, ids, near, setup } from "../../helpers/music-session-setup.js";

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

// The replay's clock (music-session-run.js) running a second per look.
function slowly(t) {
  const now = performance.now;
  let ms = 0;
  performance.now = () => (ms += 1000);
  t.after(() => (performance.now = now));
}

test("a session comes back however slowly it replays, and Load Log takes a slow log too", async (t) => {
  const storage = new Storage(),
    save = createAutosave(storage, "LIVE/1");
  const { c, run } = await setup();
  run(1.5);
  c.choose(0, "G=B");
  run(5);
  save.save(c);
  slowly(t);
  const again = fresh();
  assert.equal(createAutosave(storage, "LIVE/1").restore(again), true);
  assert.deepEqual(ids(again), ["a1", "b1"]);
  const other = fresh();
  other.loadLog(c.saveLog());
  assert.deepEqual(ids(other), ["a1", "b1"]);
});

test("a kept session that fails to load for another reason than being refused is kept, to be tried again", async () => {
  const storage = new Storage();
  const { c, run } = await setup();
  run(2);
  createAutosave(storage, "LIVE/1").save(c);
  const kept = new Map(storage.items);
  const save = createAutosave(storage, "LIVE/1"),
    failing = fresh();
  failing.loadLog = () => {
    throw Error("Music log exceeds the replay limit.");
  };
  assert.equal(save.restore(failing), false);
  save.save(failing);
  assert.deepEqual(storage.items, kept, "neither the failure nor saving the session left in setup removes it");
  assert.equal(createAutosave(storage, "LIVE/1").restore(fresh()), true);
  // A session saved since takes its place as usual.
  const { c: next, run: on } = await setup();
  on(1);
  save.save(next);
  next.reset();
  save.save(next);
  assert.equal(storage.items.size, 0);
});

test("a session stopped with nothing more to play comes back where Play starts it again", async () => {
  const tweak = (w) => {
    w.nodes.START.actions = ["p1", "s1"];
    w.nodes.PA.pPlayList[0].AkMusicRanSeqPlaylistItem.Loop = "1";
  };
  const storage = new Storage();
  const { c, run } = await setup(tweak);
  run(30);
  assert.equal(c.phase, "stopped");
  createAutosave(storage, "LIVE/1").save(c);
  const w = world();
  tweak(w);
  const host = new FakeHost(),
    again = new MusicSession({ host, ...w, events: EVENTS, random: () => 0 });
  assert.ok(createAutosave(storage, "LIVE/1").restore(again));
  assert.deepEqual(again.at(), { index: c.parked.index, seconds: c.parked.seconds });
  await again.playPause();
  for (host.t = 0; host.t < 3; host.t = Math.round((host.t + 0.1) * 10) / 10) again.tick();
  assert.equal(again.phase, "playing", "it plays, rather than stopping at once");
});

test("a session a Finish stopped comes back finished", async () => {
  const storage = new Storage();
  const { c, run } = await setup(undefined, finishWorld());
  run(1);
  c.choose(0, "finish");
  run(14);
  assert.ok(c.finished);
  createAutosave(storage, "LIVE/1").save(c);
  const again = fresh();
  assert.ok(createAutosave(storage, "LIVE/1").restore(again));
  assert.deepEqual([again.phase, again.finished?.index], ["stopped", 0]);
});

test("changes held back are kept with the session", async () => {
  const storage = new Storage(),
    save = createAutosave(storage, "LIVE/1");
  const { c, run } = await setup();
  c.setInputTiming("last");
  run(1.5);
  c.setCondition("G", "B");
  await c.pause();
  assert.ok(c.queued);
  save.save(c);
  const again = fresh();
  assert.ok(createAutosave(storage, "LIVE/1").restore(again));
  assert.deepEqual(again.schedule.saved(), c.schedule.saved());
  assert.equal(again.effective().groups.G, "B", "shown as waiting");
  // A pick held back for the last decision point likewise.
  c.cancelHeld();
  c.choose(0, "G=B", "last");
  assert.equal(c.schedule.pickFor(0), "G=B");
  save.save(c);
  const picked = fresh();
  assert.ok(createAutosave(storage, "LIVE/1").restore(picked));
  assert.equal(picked.schedule.pickFor(0), "G=B");
  // A save from before changes were kept loads without them.
  const old = JSON.parse(storage.getItem("sc-music.session:LIVE/1"));
  delete old.changes;
  storage.setItem("sc-music.session:LIVE/1", JSON.stringify(old));
  const plain = fresh();
  assert.ok(createAutosave(storage, "LIVE/1").restore(plain));
  assert.equal(plain.schedule.held, null);
});
