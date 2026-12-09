import test from "node:test";
import assert from "node:assert/strict";
import { clipGeometry, laneFraction, playheadLeft, timelineRows } from "./model.ts";
import type { PlayableSegment } from "../../../../../types/player.d.ts";

test("lane clicks map to a clamped fraction of the lane", () => {
  const rect = { left: 100, width: 200 };
  assert.equal(laneFraction(150, rect), 0.25);
  assert.equal(laneFraction(50, rect), 0);
  assert.equal(laneFraction(400, rect), 1);
  assert.equal(laneFraction(150, { left: 100, width: 0 }), null);
});

test("clips and the playhead are placed as percentages of the segment", () => {
  assert.deepEqual(clipGeometry({ at: 2, length: 4 }, 8000), { left: 25, width: 50 });
  // Very short clips stay visible.
  assert.deepEqual(clipGeometry({ at: 0, length: 0.01 }, 8000), { left: 0, width: 0.5 });
  assert.equal(playheadLeft(4, 8000), 50);
  assert.equal(playheadLeft(12, 8000), 100);
});

const clip = (trackID: number, sourceID: number, at: number) =>
  ({ trackID, sourceID, fPlayAt: at, fBeginTrimOffset: 0, fEndTrimOffset: 0, fSrcDuration: 4000 });
const segment = { durationMs: 8000, tracks: [{ id: 1, clips: [clip(7, 42, 2000), clip(7, 42, 6000), clip(8, 43, 0), clip(7, 44, 0)] }] } as unknown as PlayableSegment;
const media = { 42: { audio: "audio/42.wav", channels: 6, loopingInfo: {} }, 43: { audio: "audio/43.wav" } } as never;

test("a row shows the clips of the take playing and its recordings with audio, once each", () => {
  const [row] = timelineRows(segment, media, {}, true);
  assert.equal(row.label, "L1");
  assert.equal(row.title, "Layer 1 · Track 1");
  assert.deepEqual(row.clips.map(({ left, width }) => [left, width]), [[25, 50], [75, 50], [0, 50]]);
  assert.equal(row.clips[0].title, "Clip 42 · 2.00s (4.00s)");
  assert.deepEqual(row.parts, [{ sourceID: 42, path: "audio/42.wav", loops: true, channels: 6 }]);
  assert.deepEqual(timelineRows(segment, media, { 1: 8 }, true)[0].parts.map((p) => p.sourceID), [43]);
  assert.deepEqual(timelineRows(segment, media, {}, false)[0].parts, [], "no audio, no recordings to play");
});
