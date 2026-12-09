import test from "node:test";
import assert from "node:assert/strict";
import { ARM_DELAY, ARMED, createRemovals } from "../../../src/ui/live/removal.ts";

// Manual timers: run(ms) fires what is due.
function timers() {
  let now = 0, next = 1;
  const pending = new Map();
  return {
    later: (fn, ms) => (pending.set(next, { fn, at: now + ms }), next++),
    cancel: (id) => pending.delete(id),
    run(ms) {
      now += ms;
      for (const [id, t] of [...pending].sort((a, b) => a[1].at - b[1].at))
        if (t.at <= now) pending.delete(id), t.fn();
    },
  };
}
function setup(trialResult = { substantial: false, note: "", dropped: 0 }) {
  const log = [], t = timers();
  let log_ = "1:3:0";
  const r = createRemovals({
    trial: (line) => (log.push(["trial", line.text]), typeof trialResult === "function" ? trialResult(line) : trialResult),
    remove: (line) => log.push(["remove", line.text]),
    cancelHeld: (id) => log.push(["cancel", id]),
    logKey: () => log_,
    later: t.later, cancel: t.cancel,
  });
  return { r, log, t, setLog: (k) => (log_ = k) };
}
const input = { at: 1, text: "Situation → Battle", kind: "input", input: 4 };
const MUSIC = { substantial: true, note: "The music changes from 0:03.", dropped: 2 };

test("a removal that leaves the music as it is happens at once", () => {
  const { r, log } = setup();
  r.press("a", input);
  assert.deepEqual(log, [["trial", "Situation → Battle"], ["remove", "Situation → Battle"]]);
  assert.equal(r.armed.value, null);
});

test("pointing at a × tries the removal after a moment; leaving first tries nothing", () => {
  const { r, log, t } = setup(MUSIC);
  r.pointAt("a", input);
  r.stopPointing("a");
  t.run(ARM_DELAY);
  assert.deepEqual(log, []);
  r.pointAt("a", input);
  t.run(ARM_DELAY);
  assert.deepEqual(log, [["trial", "Situation → Battle"]]);
  assert.equal(r.tried("a", input).result, MUSIC);
});

test("a removal that changes the music takes a second click, and says what changes", () => {
  const { r, log, t } = setup(MUSIC);
  r.press("a", input);
  assert.deepEqual(r.armed.value, { key: "a", note: "The music changes from 0:03. 2 later picks no longer apply." });
  assert.deepEqual(log.map((x) => x[0]), ["trial"]);
  r.press("a", input);
  assert.deepEqual(log.map((x) => x[0]), ["trial", "remove"]);
  assert.equal(r.armed.value, null);
  r.press("a", input);
  t.run(ARMED);
  assert.equal(r.armed.value, null, "an armed removal is given up after a while");
});

test("only one line is armed; another line, a changed log or forgetting the line gives it up", () => {
  const { r, setLog } = setup(MUSIC);
  r.press("a", input);
  r.press("b", { ...input, text: "Other" });
  assert.equal(r.armed.value.key, "b");
  setLog("1:4:0");
  r.check("b");
  assert.equal(r.armed.value, null);
  assert.equal(r.tried("b", input), null, "a trial stands only while the log does");
  r.press("b", input);
  r.forget("b");
  assert.equal(r.armed.value, null);
});

test("a waiting change is cancelled at once, with no trial", () => {
  const { r, log } = setup(MUSIC);
  r.press("w", { at: 9, text: "Waiting · Mission → D", kind: "waiting", input: 7 });
  assert.deepEqual(log, [["cancel", 7]]);
  assert.equal(r.tryLine("w", { kind: "waiting", text: "x", at: 0 }), null);
  assert.equal(r.tryLine("g", { kind: "game", text: "x", at: 0 }), null, "a line the listener did not make has nothing to try");
});

test("a line the music comes to depend on after it was tried is tried afresh", () => {
  const { r } = setup({ substantial: false, note: "", dropped: 0 });
  r.tryLine("a", input);
  assert.ok(r.tried("a", input));
  assert.equal(r.tried("a", { ...input, required: true }), null);
});

test("dispose stops every timer", () => {
  const { r, log, t } = setup(MUSIC);
  r.pointAt("a", input);
  r.press("b", input);
  r.dispose();
  t.run(ARMED);
  assert.deepEqual(log.map((x) => x[0]), ["trial"]);
  assert.equal(r.armed.value, null);
});
