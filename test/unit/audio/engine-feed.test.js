// How a voice's clips get their audio (src/audio/engine-feed.ts), and how the
// Player reports a voice that cannot be fed.
import test from "node:test";
import assert from "node:assert/strict";
import { FEED_AHEAD, feedEach, feedVoice, moment, offline, stopSources } from "../../../src/audio/engine-feed.ts";
import { Player } from "../../../src/audio/engine.ts";

const RATE = 48000;

test("moment puts a feed's frames on the context's own frames", () => {
  const f = { when: 1.00001, stream: { rate: RATE } };
  assert.equal(moment(f, 0, RATE), 48000 / RATE, "the clip starts on the nearest context frame");
  assert.equal(moment(f, 480, RATE), 48480 / RATE);
  const other = { when: 1.00001, stream: { rate: 44100 } };
  assert.equal(moment(other, 44100, RATE), 48000 / RATE + 1, "a recording at another rate counts in its own frames");
  const unknown = { when: 0.5, stream: { rate: RATE } };
  assert.equal(moment(unknown, RATE, 0), 1.5, "a context without a rate counts from the clip's start");
});

test("stopSources stops each source, at once or at a time, past one that will not", () => {
  const stopped = [];
  const sources = [{ stop: () => { throw Error("already"); } }, { stop: (...a) => stopped.push(a) }];
  stopSources(sources);
  stopSources(sources, 4);
  assert.deepEqual(stopped, [[], [4]]);
});

// A stream of `pieces` pieces of `frames` frames, all decoded.
function stream(pieces, frames = RATE) {
  return {
    rate: RATE,
    total: pieces * frames,
    find: (from) => (from < pieces * frames ? { start: Math.floor(from / frames) * frames, frames, buffer: "piece" + Math.floor(from / frames) } : null),
  };
}
function context(o = {}) {
  const starts = [];
  return {
    starts,
    currentTime: 0,
    sampleRate: RATE,
    createBufferSource() {
      const s = { connect() {}, start: (when, offset, duration) => starts.push([s.buffer, when, offset, duration]) };
      return s;
    },
    ...o,
  };
}

test("feedVoice lays a clip's pieces one after another, only as far ahead as FEED_AHEAD live", () => {
  const ctx = context(),
    f = { stream: stream(20), w: { startPos: 0, len: 20, repeats: false }, when: 1, cursor: 0, into: {}, sources: [] },
    v = { feeds: [f], sources: [] };
  feedVoice(v, ctx);
  assert.deepEqual(ctx.starts.map(([b, when]) => [b, when]), Array.from({ length: FEED_AHEAD }, (_, i) => ["piece" + i, 1 + i]), "up to " + FEED_AHEAD + " s ahead");
  assert.equal(v.sources.length, FEED_AHEAD);
  assert.equal(f.sources.length, FEED_AHEAD);
  ctx.currentTime = 2.5;
  feedVoice(v, ctx);
  assert.equal(ctx.starts.at(-1)[1], 1 + FEED_AHEAD + 1, "more as time goes on");
  assert.equal(offline(ctx), false);
});

test("an offline context takes everything at once; a late piece joins part-way in", () => {
  const ctx = context({ startRendering() {} }),
    v = { feeds: [{ stream: stream(20), w: { startPos: 0, len: 20, repeats: false }, when: 0, cursor: 0, into: {} }], sources: [] };
  feedVoice(v, ctx);
  assert.equal(ctx.starts.length, 20);
  const live = context({ currentTime: 1.5 }),
    late = { feeds: [{ stream: stream(4), w: { startPos: 0, len: 4, repeats: false }, when: 0, cursor: 0, into: {} }], sources: [] };
  feedVoice(late, live);
  const [buffer, when, offset] = live.starts[0];
  assert.equal(buffer, "piece1");
  assert.ok(when > 1.5 && when < 1.53 && Math.abs(offset - (when - 1)) < 1e-9, "joins just after now, where the piece is then");
});

test("feedEach reports a voice that fails once, and feeds the others", () => {
  const bad = { id: "bad" },
    good = { id: "good" },
    fed = [],
    reports = [],
    reported = new WeakSet();
  const feed = (v) => {
    if (v === bad) throw Error("boom");
    fed.push(v.id);
  };
  feedEach([bad, good], feed, (e, v) => reports.push([v.id, e.message]), reported);
  feedEach([bad, good], feed, (e, v) => reports.push([v.id, e.message]), reported);
  assert.deepEqual(fed, ["good", "good"]);
  assert.deepEqual(reports, [["bad", "boom"]]);
  feedEach([bad, good], feed, () => {
    throw Error("a listener's fault");
  });
  assert.deepEqual(fed, ["good", "good", "good"], "a report that throws stops nothing");
});

test("the Player reports a voice it cannot feed through onError, once, and plays the rest", () => {
  const player = new Player({}, {}),
    errors = [],
    fed = [];
  player.onError = (e) => errors.push(e);
  const bad = { id: "seg-bad" },
    good = { id: "seg-good" };
  player.voices.add(bad).add(good);
  player.feed = (v) => {
    if (v === bad) throw Error("no buffer");
    fed.push(v.id);
  };
  player.feedAll();
  player.feedAll();
  assert.deepEqual(fed, ["seg-good", "seg-good"]);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /seg-bad.*no buffer/);
  assert.equal(errors[0].cause.message, "no buffer");
});
