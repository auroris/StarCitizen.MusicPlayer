import test from "node:test";
import { effect } from "@preact/signals-core";
import assert from "node:assert/strict";
import { memoryStorage } from "../../helpers/memory-storage.js";
import { createCueLookup, createLive } from "../../../src/state/live.ts";

// Manual timers: run(ms) fires what is due.
function fakeTimers() {
  let now = 0,
    next = 1;
  const pending = new Map();
  return {
    pending,
    setTimeout(fn, ms) {
      pending.set(next, { fn, at: now + ms });
      return next++;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
    setInterval(fn, ms) {
      pending.set(next, { fn, at: now + ms, every: ms });
      return next++;
    },
    clearInterval(id) {
      pending.delete(id);
    },
    run(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...pending].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [id, t] = due;
        now = t.at;
        if (t.every) t.at += t.every;
        else pending.delete(id);
        t.fn();
      }
      now = end;
    },
  };
}

const idleSession = () => ({ phase: "stopped", pause: async () => {}, forget() {} });

function setup({ session = idleSession(), restores = false, live = false } = {}) {
  const log = [];
  const timers = fakeTimers();
  const state = { session };
  const autosave = {
    save: (s) => log.push(["save", s]),
    restore: (s) => (log.push(["restore", s]), restores),
  };
  const ctl = createLive({
    autosave,
    getSession: () => state.session,
    onStatus: (text) => log.push(["status", text]),
    stopLibrary: () => log.push(["stopLibrary"]),
    resumeLibrary: () => log.push(["resumeLibrary"]),
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
  });
  // What the page's effects do: show the mode (and mount on entering), and
  // draw the view on news.
  let first = true;
  effect(() => {
    const on = ctl.shown.value;
    if (!first) log.push(["show", on]);
  });
  effect(() => {
    void ctl.news.value;
    if (!first) log.push(["refresh"]);
  });
  first = false;
  if (live) {
    ctl.setMode(true);
    log.length = 0;
  }
  return { ctl, log, timers, state };
}

const saves = (log) => log.filter(([kind]) => kind === "save").length;

test("live act: refreshes at once and saves once, 400 ms after a run of actions", () => {
  const { ctl, log, timers } = setup();
  const calls = [];
  const move = ctl.act((v) => calls.push(v));
  move(1);
  timers.run(300);
  move(2);
  timers.run(300);
  move(3);
  assert.deepEqual(calls, [1, 2, 3]);
  assert.equal(log.filter(([k]) => k === "refresh").length, 3);
  assert.equal(saves(log), 0);
  timers.run(399);
  assert.equal(saves(log), 0);
  timers.run(1);
  assert.equal(saves(log), 1);
});

test("live act: a thrown error and a rejected promise reach the status line", async () => {
  const { ctl, log, timers } = setup();
  ctl.act(() => {
    throw new Error("boom");
  })();
  assert.deepEqual(log.slice(0, 2), [["status", "boom"], ["refresh"]]);
  log.length = 0;
  ctl.act(() => Promise.reject(new Error("later")))();
  assert.deepEqual(log, [["refresh"]]);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(log, [["refresh"], ["status", "later"], ["refresh"]]);
  timers.run(400);
  assert.equal(saves(log), 1);
});

test("live act: a resolved promise refreshes again once it settles", async () => {
  const { ctl, log } = setup();
  let resolve;
  ctl.act(() => new Promise((r) => (resolve = r)))("x");
  assert.deepEqual(log, [["refresh"]]);
  resolve();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(log, [["refresh"], ["refresh"]]);
});

test("live autosave: every 5 s while playing, and keep() only with a session", () => {
  const { ctl, log, timers, state } = setup();
  timers.run(5000);
  assert.equal(saves(log), 0);
  state.session.phase = "playing";
  timers.run(10000);
  assert.equal(saves(log), 2);
  ctl.keep();
  assert.equal(saves(log), 3);
  state.session = undefined;
  ctl.keep();
  timers.run(5000);
  assert.equal(saves(log), 3);
});

test("live autosave: with real storage, act debounces the saved session", () => {
  const timers = fakeTimers();
  const storage = memoryStorage();
  let writes = 0;
  const setItem = storage.setItem;
  storage.setItem = (k, v) => (writes++, setItem(k, v));
  const session = { phase: "stopped" }; // nothing to keep: no timeline
  storage.setItem("sc-music.session:LIVE/1", "{}");
  writes = 0;
  const { act } = createLive({
    storage,
    catalog: "LIVE/1",
    getSession: () => session,
    onStatus() {},
    ...timers,
  });
  act(() => {})();
  act(() => {})();
  assert.ok(storage.map.has("sc-music.session:LIVE/1"));
  timers.run(400);
  // A session without a timeline clears what was kept for this catalog.
  assert.equal(storage.map.has("sc-music.session:LIVE/1"), false);
  assert.equal(writes, 0);
});

test("live mode: setMode(false) pauses and forgets the session and clears the status", async () => {
  const calls = [];
  const session = {
    pause: () => (calls.push("pause"), Promise.reject(new Error("pause failed"))),
    forget: () => calls.push("forget"),
  };
  const { ctl, log } = setup({ session, live: true });
  ctl.setMode(false);
  assert.deepEqual(calls, ["pause", "forget"]);
  assert.deepEqual(log, [
    ["show", false],
    ["status", ""],
    ["resumeLibrary"],
    ["refresh"],
  ]);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(log.at(-1), ["status", "pause failed"]);
  log.length = 0;
  ctl.setMode(false);
  assert.deepEqual(log, [], "no change, nothing done");
});

test("live mode: setMode(false) without a session only switches", () => {
  const { ctl, log, state } = setup({ live: true });
  state.session = undefined;
  ctl.setMode(false);
  assert.deepEqual(log.map(([k]) => k), ["show", "status", "resumeLibrary", "refresh"]);
});

test("live mode: setMode(true) shows Music Logic, stops the Library, and says a restore once", () => {
  const { ctl, log } = setup({ restores: true });
  assert.equal(ctl.restore({ id: "s" }), true);
  log.length = 0;
  ctl.setMode(true);
  assert.deepEqual(log, [
    ["show", true],
    ["stopLibrary"],
    ["status", "Restored last session"],
    ["refresh"],
  ]);
  assert.equal(ctl.isLive(), true);
  ctl.setMode(false);
  log.length = 0;
  ctl.setMode(true);
  assert.deepEqual(log.find(([k]) => k === "status"), ["status", ""]);
});

test("live mode: entering for a fresh start does not announce the restore it replaces", () => {
  const { ctl, log } = setup({ restores: true });
  ctl.restore({ id: "s" });
  log.length = 0;
  ctl.setMode(true, { fresh: true });
  assert.deepEqual(log.find(([k]) => k === "status"), ["status", ""]);
  ctl.setMode(false);
  log.length = 0;
  ctl.setMode(true);
  assert.deepEqual(log.find(([k]) => k === "status"), ["status", ""], "the notice is spent");
});

test("live mode: no restored session means an empty status on entering", () => {
  const { ctl, log } = setup({ restores: false });
  ctl.restore({});
  ctl.setMode(true);
  assert.deepEqual(log.find(([k]) => k === "status"), ["status", ""]);
});

test("cue lookup: finds the Library entry for a piece once", () => {
  let reads = 0;
  const cues = [
    { id: "A", choices: ["a1", "a2"] },
    { id: "B" },
    { id: "C", choices: ["c1"] },
  ];
  const lookup = createCueLookup(() => (reads++, cues));
  assert.equal(lookup("c1").id, "C");
  assert.equal(lookup("a2").id, "A");
  assert.equal(lookup("zz"), null);
  assert.equal(lookup("c1").id, "C");
  assert.equal(lookup("zz"), null);
  assert.equal(reads, 3);
});

test("sync publishes the session's structure; Where next and the history families are the store's", () => {
  const storage = memoryStorage();
  const session = { phase: "playing" };
  let phase = "playing";
  const ctl = createLive({
    storage, catalog: "x", getSession: () => session, onStatus() {},
    setInterval() {}, describe: () => ({ phase, entries: [{ id: "a", state: "current" }] }),
  });
  const shownPhase = ctl.structure.field("phase");
  ctl.sync();
  assert.equal(shownPhase.value, "playing");
  assert.deepEqual(ctl.structure.entryIds.value, ["a"]);
  phase = "paused";
  ctl.sync();
  assert.equal(shownPhase.value, "paused");

  ctl.whereNext.show("a");
  assert.deepEqual(ctl.whereNext.ways.value, { open: true, pinned: "a" });
  ctl.pointed.value = { index: 0, id: "x", when: "soon", needs: [] };
  ctl.whereNext.hide();
  assert.deepEqual(ctl.whereNext.ways.value, { open: false, pinned: null });
  assert.equal(ctl.pointed.value, null, "closing it lets go of the option pointed at");
  ctl.whereNext.setTiming("last");
  ctl.whereNext.remember({ keep: true });
  assert.deepEqual(JSON.parse(storage.getItem("sc-music.where-next")), { when: "last", keep: true });

  assert.equal(ctl.families.value.logic, false, "Logic timers start hidden");
  ctl.showFamilies(["yours", "logic"]);
  assert.deepEqual(ctl.families.value, { yours: true, game: false, system: false, logic: true });
  const again = createLive({ storage, catalog: "x", getSession: () => session, onStatus() {}, setInterval() {} });
  assert.equal(again.whereNext.timing.value, "last");
  assert.equal(again.families.value.logic, true);
});

test("dispose clears the periodic autosave interval and any pending debounced save", () => {
  const { ctl, log, timers, state } = setup();
  state.session = { ...idleSession(), phase: "playing" };
  ctl.act(() => {})();
  assert.equal(timers.pending.size, 2);
  ctl.dispose();
  assert.equal(timers.pending.size, 0);
  timers.run(10000);
  assert.equal(saves(log), 0);
});

test("pathbuilder route and routeStatus signals sync without requiring news subscriptions", () => {
  const session = { ...idleSession(), route: null, routeStatus: "" };
  const ctl = createLive({
    storage: memoryStorage(),
    catalog: "x",
    getSession: () => session,
    onStatus() {},
    setInterval() {},
    describe: () => ({ phase: "playing", entries: [] }),
  });
  let updates = 0;
  const dispose = effect(() => {
    void [ctl.pathbuilder.route.value, ctl.pathbuilder.routeStatus.value];
    updates++;
  });
  assert.equal(updates, 1);
  ctl.sync();
  assert.equal(updates, 1, "no route change emits no signal update");
  session.route = { origin: 11, entry: 0, hops: [{ segment: 12, target: 12, kind: "written" }], held: "opt" };
  session.routeStatus = "Route active";
  ctl.sync();
  assert.equal(updates, 2);
  assert.equal(ctl.pathbuilder.route.value?.hops[0].segment, 12);
  assert.equal(ctl.pathbuilder.routeStatus.value, "Route active");
  dispose();
});
