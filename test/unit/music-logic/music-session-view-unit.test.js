// What the view is given (music-session-view.js): the log as one stretch of
// time (spans) and each entry's voice records (records), on plain entries.
// snapshot() reads most of the session and is left to the session tests.
import test from "node:test";
import assert from "node:assert/strict";
import { RATE } from "../../../src/music-logic/engine/engine.ts";
import { FINISH } from "../../../src/music-logic/session/record.ts";
import { records, spans } from "../../../src/music-logic/session/view.ts";

// An entry: origin and entry time in seconds; duration and exit in seconds.
const entry = (origin, enteredAt, o = {}) => ({
  voice: "v" + origin,
  origin: origin * RATE,
  enteredAt: enteredAt * RATE,
  duration: 10,
  exit: 8,
  records: new Map(),
  ...o,
});
function stub(entries, o = {}) {
  const voices = new Map(o.voices ?? []);
  return {
    entries,
    floor: 0,
    record: { voice: (id) => voices.get(id) ?? null },
    selectedOf: (e) => e.selected ?? "continue",
    ...o,
  };
}

test("spans of an empty log", () => {
  assert.deepEqual(spans(stub([])), []);
});

test("one entry starts where its voice starts, and ends at its exit cue", () => {
  const s = stub([entry(1, 2)], { voices: [["v1", { start: 1.5 * RATE }]] });
  assert.deepEqual(spans(s), [{ zero: 0, start: 0.5, end: 8 }]);
});

test("without a voice record the first entry starts at its origin, or the floor", () => {
  assert.deepEqual(spans(stub([entry(1, 2)])), [{ zero: 0, start: 0, end: 8 }]);
  assert.deepEqual(spans(stub([entry(1, 2)], { floor: 1.25 * RATE })), [{ zero: 0, start: 0.25, end: 8 }]);
});

test("later entries take over where they enter, never before the one ahead", () => {
  const s = stub([entry(1, 1), entry(9, 10), entry(8, 9.5)]);
  const out = spans(s);
  assert.deepEqual(out.map((x) => x.zero), [0, 8, 7]);
  assert.deepEqual(out.map((x) => x.start), [0, 9, 9], "the third entry's 8.5 is held at 9");
  assert.equal(out.at(-1).end, 15);
});

test("the last entry ends where it ended, or plays to its end when finished or without an exit cue", () => {
  assert.equal(spans(stub([entry(0, 0, { endPos: 4 })]))[0].end, 4, "where the next took over or playback stopped");
  assert.equal(spans(stub([entry(0, 0, { selected: FINISH })]))[0].end, 10, "a Finish plays the outro");
  assert.equal(spans(stub([entry(0, 0, { exit: 0 })]))[0].end, 10, "no exit cue");
  assert.equal(spans(stub([entry(0, 0, { endPos: 0 })]))[0].end, 0, "an end position of zero counts");
});

test("records puts each entry's voices on the log's timeline in seconds", () => {
  const v = {
    segment: "a1",
    kind: "segment",
    takes: { t: 0 },
    sync: "ExitMarker",
    origin: 3 * RATE,
    offset: RATE / 2,
    start: 3.5 * RATE,
    stopAt: 9 * RATE,
    points: [[3.5 * RATE, 1, true], [8 * RATE, 0, false]],
  };
  const out = records([entry(1, 1), entry(2, 2, { records: new Map([["v", v]]) })]);
  assert.deepEqual(out, [
    { index: 0, at: 0, items: [] },
    {
      index: 1,
      at: 1,
      items: [
        {
          segmentId: "a1",
          kind: "segment",
          takes: { t: 0 },
          sync: "ExitMarker",
          rel: 1,
          offset: 0.5,
          stop: 6,
          origin: 2,
          start: 2.5,
          end: 8,
          points: [[2.5, 1, true], [7, 0, false]],
        },
      ],
    },
  ]);
  assert.deepEqual(records([]), []);
});
