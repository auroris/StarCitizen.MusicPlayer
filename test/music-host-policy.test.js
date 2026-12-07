import test from "node:test";
import assert from "node:assert/strict";
import {
  evictions,
  placement,
  recordings,
  renderSpan,
  renderSteps,
  trimSilence,
  voiceSync,
  warmPlan,
} from "../public/music-host-policy.js";

const MB = 1024 * 1024;

test("recordings lists each take's audio with its decoded size", () => {
  const segment = {
    tracks: [
      { id: "t1", clips: [{ trackID: "0", sourceID: "a" }, { trackID: "1", sourceID: "b" }, { trackID: "0", sourceID: "a" }] },
      { id: "t2", clips: [{ trackID: "0", sourceID: "mono" }, { trackID: "0", sourceID: "quiet" }, { trackID: "0", sourceID: "none" }] },
      { id: "t3", clips: [{ trackID: "0", sourceID: "x", audio: "own.wav" }] },
    ],
  };
  const media = {
    a: { audio: "a.wav", durationSeconds: 2, channels: 2 },
    b: { audio: "b.wav", durationSeconds: 1, channels: 2 },
    mono: { audio: "mono.wav", durationSeconds: 1, channels: 1 },
    quiet: { audio: "quiet.wav", durationSeconds: 1, silent: true },
    none: {},
  };
  assert.deepEqual(
    [...recordings(segment, {}, media, 48000)],
    [["a.wav", 2 * 48000 * 2 * 4], ["mono.wav", 48000 * 4], ["own.wav", 0]],
  );
  assert.deepEqual([...recordings(segment, { t1: "1" }, media, 1000).keys()], ["b.wav", "mono.wav", "own.wav"], "takes pick the sub-track");
  assert.equal(recordings(segment, { t1: "1" }, { ...media, b: { audio: "b.wav", durationSeconds: 1 } }, 1000).get("b.wav"), 8000, "stereo when unknown");
  assert.deepEqual([...recordings(undefined, {}, media)], []);
});

test("warmPlan takes pieces in order while they fit, skipping a whole piece that does not", () => {
  const need = (...pairs) => new Map(pairs);
  for (const [needs, limit, wanted, why] of [
    [[need(["a", 4 * MB]), need(["b", 4 * MB])], 8 * MB, ["a", "b"], "exactly at the limit"],
    [[need(["a", 4 * MB]), need(["b", 4 * MB + 1])], 8 * MB, ["a"], "one byte over"],
    [[need(["a", 4 * MB]), need(["big", 9 * MB]), need(["c", 2 * MB])], 8 * MB, ["a", "c"], "a later piece still fits"],
    [[need(["a", 4 * MB]), need(["a", 4 * MB], ["b", 4 * MB])], 8 * MB, ["a", "b"], "shared audio counts once"],
    [[need(["a", 4 * MB], ["b", 5 * MB])], 8 * MB, [], "a piece never splits"],
    [[], 8 * MB, [], "nothing asked"],
  ])
    assert.deepEqual([...warmPlan(needs, limit).wanted.keys()], wanted, why);
});

test("warmPlan queues only what is not pinned or decoding, and drops pins no longer wanted", () => {
  const pinned = new Map([["a", {}], ["old", {}]]);
  const plan = warmPlan([new Map([["a", 1], ["b", 1], ["c", 1]])], 10, { pinned, current: "b" });
  assert.deepEqual(plan.queue, ["c"]);
  assert.deepEqual(plan.drop, ["old"]);
  assert.equal(pinned.size, 2, "the caller's pins are not touched");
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

test("evictions drop failed unused loads and the oldest unused beyond the spare ones", () => {
  const loads = new Map([
    ["u1", {}],
    ["used", { failed: "x" }],
    ["u2", { failed: "x" }],
    ["u3", {}],
    ["u4", {}],
  ]);
  const used = new Set(["used"]);
  assert.deepEqual(evictions(loads, used, 2), ["u2", "u1"], "failed first, then oldest down to two spare");
  assert.deepEqual(evictions(loads, used, 4), ["u2"], "within the spare: only failed ones");
  assert.deepEqual(evictions(loads, used, 0).sort(), ["u1", "u2", "u3", "u4"]);
  assert.deepEqual(evictions(new Map(), used, 2), []);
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
