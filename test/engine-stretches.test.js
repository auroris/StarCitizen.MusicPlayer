// The book-keeping of a switch track's stretches (public/engine-stretches.js)
// over a stand-in for the player's audio graph.
import test from "node:test";
import assert from "node:assert/strict";
import { moveEnd, restretch, retake, takeKey, wantedStretches } from "../public/engine-stretches.js";

// A voice from 0 to 10 s whose track "t" switches between sub-tracks 0 and 1.
function voice() {
  return {
    switched: new Set(["t"]),
    segment: { tracks: [{ id: "t", clips: [{ trackID: "0" }, { trackID: "1" }] }] },
    prepared: { takes: { t: "0" } },
    start: 0,
    end: 10,
    stretches: new Map(),
    takeGains: new Map(),
  };
}
// Each sub-track one clip at 10 frames a second; a window is its stretch, cut to the voice.
function graph(v, { failed = [] } = {}) {
  const calls = [];
  return {
    calls,
    window: (c, { from, until = Infinity }) => ({ len: Math.min(until, v.end) - from }),
    clips: (track, take) => [{ track, take, stream: { rate: 10, failed: failed.includes(take) ? Error("gone") : null } }],
    add(c, w, s) {
      const key = takeKey(s.track, s.take);
      if (!v.takeGains.has(key)) v.takeGains.set(key, { node: { gain: key }, stamp: "[]" });
      const f = { clip: c, w, stream: c.stream, cursor: 0, sources: [] };
      calls.push(["add", key, s.from, w.len]);
      return f;
    },
    drop: (f) => calls.push(["drop", f.clip.take]),
    cut: (f, frames) => calls.push(["cut", f.clip.take, frames]),
    automate: (param, points, now) => calls.push(["automate", param, points, now]),
  };
}
// To `take` at `at` s, the fade over the second before.
const swapTo = (take, at) => ({ track: "t", take, out: [[at - 1, 1, true], [at, 0, false]], in: [[at - 1, 0, true], [at, 1, false]] });

test("wantedStretches gives each switch track's stretches by track, sub-track and start", () => {
  const v = voice();
  assert.deepEqual([...wantedStretches(v, []).keys()], ["t|0|0"]);
  const wanted = wantedStretches(v, [swapTo("1", 5), { ...swapTo("0", 8), track: "other" }]);
  assert.deepEqual([...wanted.keys()], ["t|0|0", "t|1|4"], "another track's swap is not this one's");
  assert.deepEqual(wanted.get("t|0|0"), { take: "0", from: 0, until: 5, gain: swapTo("1", 5).out, track: "t" });
});

test("a stretch whose end moves keeps its feeds and stops what it fed past the new end", () => {
  const v = voice(),
    g = graph(v);
  restretch(v, [], 0, g);
  assert.deepEqual(g.calls, [["add", "t|0", 0, 10]], "sub-track 0 throughout; its gain has no fades to follow");
  const [f] = v.stretches.get("t|0|0").feeds;
  f.cursor = 80; // fed up to 8 s
  g.calls.length = 0;
  restretch(v, [swapTo("1", 5)], 2, g);
  assert.equal(v.stretches.get("t|0|0").feeds[0], f, "the same feed: what plays goes on");
  assert.equal(f.w.len, 5);
  assert.equal(f.cursor, 50, "fed no further than the new end");
  assert.deepEqual(g.calls, [
    ["cut", "0", 50],
    ["add", "t|1", 4, 6],
    ["automate", "t|0", swapTo("1", 5).out, 2],
    ["automate", "t|1", swapTo("1", 5).in, 2],
  ]);
  // Taken back before it is heard: 1 goes, 0 runs to the end again, its
  // feed going on from where it was cut, and its gain held open.
  g.calls.length = 0;
  restretch(v, [], 3, g);
  assert.equal(f.w.len, 10);
  assert.equal(f.cursor, 50);
  assert.deepEqual(g.calls, [
    ["drop", "1"],
    ["automate", "t|0", [[3, 1, true]], 3],
    ["automate", "t|1", [[3, 1, true]], 3],
  ]);
  assert.deepEqual([...v.stretches.keys()], ["t|0|0"]);
});

test("moveEnd cuts only a feed already past the new end", () => {
  const cuts = [],
    g = { cut: (f, frames) => cuts.push(frames) };
  const f = { stream: { rate: 48000 }, cursor: 1000 };
  moveEnd(f, { len: 1 }, g);
  assert.deepEqual([f.cursor, cuts], [1000, []], "not yet there");
  moveEnd(f, { len: 0.01 }, g);
  assert.deepEqual([f.cursor, cuts], [480, [480]]);
  moveEnd(f, { len: -1 }, g);
  assert.deepEqual([f.cursor, cuts], [0, [480, 0]], "an end before the window's start cuts it all");
});

test("a new stretch leaves out clips that cannot be read or that start after it", () => {
  const v = voice(),
    g = graph(v, { failed: ["1"] });
  restretch(v, [swapTo("1", 5)], 0, g);
  assert.deepEqual(g.calls.filter((c) => c[0] === "add"), [["add", "t|0", 0, 5]]);
  assert.deepEqual(v.stretches.get("t|1|4").feeds, [], "kept, without audio");
  const late = voice();
  late.end = 3;
  const lg = graph(late);
  restretch(late, [swapTo("1", 5)], 0, lg);
  assert.deepEqual([...late.stretches.keys()], ["t|0|0"], "begins after the voice ends: no stretch at all");
});

test("retake leaves a gain alone while its fades are unchanged", () => {
  const v = voice(),
    calls = [];
  v.takeGains.set("t|0", { node: { gain: "g" }, stamp: "[]" });
  v.stretches.set("t|0|4", { track: "t", take: "0", from: 4, gain: [[5, 0, false]] });
  v.stretches.set("t|0|0", { track: "t", take: "0", from: 0, gain: [[1, 1, true]] });
  const automate = (...a) => calls.push(a);
  retake(v, 0, automate);
  assert.deepEqual(calls, [["g", [[1, 1, true], [5, 0, false]], 0]], "in order of their starts");
  retake(v, 1, automate);
  assert.equal(calls.length, 1);
});
