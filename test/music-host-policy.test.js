import test from "node:test";
import assert from "node:assert/strict";
import {
  claimFrom,
  placement,
  renderSpan,
  renderSteps,
  swapStretches,
  timedSwap,
  trimSilence,
  voiceSync,
} from "../public/music-host-policy.js";

const MB = 1024 * 1024;

test("claimFrom keeps what a voice has still to sound, moving on a step at a time", () => {
  const v = { offset: 48000, start: 96000, stopAt: 96000 + 8 * 48000 };
  assert.deepEqual(claimFrom(v, 1), { at: 0, until: 9 }, "entered a second in, it stops nine seconds into its piece");
  assert.deepEqual(claimFrom(v, 4.99), { at: 0, until: 9 });
  assert.deepEqual(claimFrom(v, 5), { at: 5, until: 9 }, "the step behind the playhead is let go");
  assert.deepEqual(claimFrom(v, 7.3, 2), { at: 6, until: 9 });
  assert.deepEqual(claimFrom({}, -1), { at: 0, until: 0 });
});

test("placement waits for a voice too far ahead, moves a late one in, and skips slivers", () => {
  const base = { now: 10, ahead: 1, soonest: 0.05, offset: 0, stop: 20 };
  for (const [o, expected, why] of [
    [{ start: 11.5 }, null, "more than `ahead` away: later"],
    [{ start: 11 }, { start: 11, offset: 0 }, "exactly `ahead` away"],
    [{ start: 10.02, offset: 1 }, { start: 10.02, offset: 1 }, "a start soon after now stays"],
    [{ start: 9.9, offset: 1 }, { start: 10.05, offset: 1.15 }, "a start the clock passed moves to now + soonest, part-way in"],
    [{ start: 5, stop: 10.07 }, { start: 10.05, offset: 5.05 }, "late, with just enough left"],
    [{ start: 5, stop: 10.055 }, null, "late, with less than a sliver left"],
    [{ start: 10.5, stop: 10.505 }, null, "too short even on time"],
  ]) {
    const got = placement({ ...base, ...o });
    if (!expected) assert.equal(got, null, why);
    else {
      assert.ok(Math.abs(got.start - expected.start) < 1e-9, why + ": start " + got.start);
      assert.ok(Math.abs(got.offset - expected.offset) < 1e-9, why + ": offset " + got.offset);
    }
  }
});

test("renderSpan keeps sounding voices by start and spans from the earliest to at least a second", () => {
  const v = (id, start, stopAt, o = {}) => ({ id, start, stopAt, ...o });
  const { items, first, end } = renderSpan([v("b", 200, 900), null, v("a", 100, 50000), v("s", 0, 10, { silent: true }), v("z", 5, 5)]);
  assert.deepEqual(items.map((x) => x.id), ["a", "b"]);
  assert.equal(first, 0);
  assert.equal(end, 50000);
  assert.deepEqual(renderSpan([v("a", 0, 10)]), { items: [v("a", 0, 10)], first: 0, end: 48000 }, "at least one second");
  const early = renderSpan([v("a", -1000, 60000)]);
  assert.equal(early.first, -1000);
  assert.equal(early.end, 61000, "from a voice that started before the log");
  assert.deepEqual(renderSpan([]), { items: [], first: 0, end: 48000 });
});

test("renderSteps applies each sync change before the voices starting at or after it", () => {
  const voices = [{ id: "a", start: 0 }, { id: "b", start: 100 }, { id: "c", start: 100 }, { id: "d", start: 300 }];
  const changes = [{ at: 500, n: 5 }, { at: 100, n: 1 }, { at: 100, n: 2 }, { at: 50, n: 0 }];
  const order = renderSteps(voices, changes).map((s) => (s.voice ? s.voice.id : "#" + s.change.n));
  assert.deepEqual(order, ["a", "#0", "#1", "#2", "b", "c", "d", "#5"], "simultaneous changes keep their order, before the voice");
  assert.deepEqual(changes.map((c) => c.n), [5, 1, 2, 0], "the caller's list is not sorted in place");
  assert.deepEqual(renderSteps([], [{ at: 1 }]), [{ change: { at: 1 } }]);
});

test("voiceSync starts a voice under its own sync once past its entry, with the running glides", () => {
  const running = { groups: { G: "R" }, parameters: {}, glides: { P: { start: 0, end: 1 } } };
  const own = { groups: { G: "V" }, parameters: {} };
  assert.deepEqual(voiceSync({ sync: own, start: 10, entryAt: 10 }, running), { ...own, glides: running.glides });
  assert.equal(voiceSync({ sync: own, start: 5, entryAt: 10 }, running), running, "before its entry");
  assert.equal(voiceSync({ sync: null, start: 10, entryAt: 0 }, running), running, "no sync of its own");
});

// Two swaps on t2: 1 → 0 at 4000 (fading in from 3000, the old one cut), 0 → 1 at 7000.
const swap = (take, at, lead, track = "t2") => ({
  track, take, at, heard: at - lead,
  in: [[at - lead, 0, true], [at, 1, false]],
  out: [[at, 1, true], [at, 0, true]],
});

test("swapStretches gives each swap the stretch its sub-track plays: from its fade-in until swapped out", () => {
  assert.deepEqual(swapStretches({ takes: {} }), [], "a voice without swaps");
  const swaps = [swap("0", 4000, 1000), swap("2", 5000, 0, "t1"), swap("1", 7000, 500)];
  assert.deepEqual(swapStretches({ swaps }).map((s) => [s.swap.track, s.swap.take, s.from, s.until]), [
    ["t2", "0", 3000, 7000],
    ["t1", "2", 5000, Infinity],
    ["t2", "1", 6500, Infinity],
  ], "each track's swaps in turn, the last until the end");
});

test("timedSwap moves every time of a swap, gains and jumps kept", () => {
  const s = swap("1", 48000, 24000);
  assert.deepEqual(timedSwap(s, (t) => 10 + t / 48000), {
    track: "t2", take: "1", at: 11, heard: 10.5,
    in: [[10.5, 0, true], [11, 1, false]],
    out: [[11, 1, true], [11, 0, true]],
  });
  assert.equal(s.at, 48000, "the swap given is left as it was");
});

test("trimSilence cuts digital silence shared by both channels at the edges", () => {
  const q = 2 ** -30;
  for (const [left, right, expected, why] of [
    [[0, q, 0, 0, 0], [0, 0, 0, -q, 0], { start: 1, stop: 4 }, "either channel keeps a frame"],
    [[0, 0, 1], [0, 0, 0], { start: 2, stop: 3 }, "leading silence"],
    [[1, 0, 0], [0, 0, 0], { start: 0, stop: 1 }, "trailing silence"],
    [[1, 0, 1], [1, 0, 1], { start: 0, stop: 3 }, "silence inside stays"],
    [[0, 0, 0], [0, 0, 0], { start: 2, stop: 3 }, "all silent: one frame kept"],
    [[0], [0], { start: 0, stop: 1 }, "one silent frame"],
    [[], [], { start: 0, stop: 0 }, "empty"],
  ])
    assert.deepEqual(trimSilence(Float32Array.from(left), Float32Array.from(right)), expected, why);
});
