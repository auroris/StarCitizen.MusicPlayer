import test from "node:test";
import assert from "node:assert/strict";
import { withFakeDom } from "../../helpers/fake-dom.js";
import { clipGeometry, laneFraction, playheadLeft, renderTimeline } from "../../../src/ui/library/parts-view.ts";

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

test("timeline clips place bars and hand downloads to the caller", async () => {
  const requests = [],
    seeks = [];
  const clip = { trackID: 7, sourceID: 42, fPlayAt: 2000, fBeginTrimOffset: 0, fEndTrimOffset: 0, fSrcDuration: 4000 };
  const section = withFakeDom(() =>
    renderTimeline({
      segment: { durationMs: 8000, tracks: [{ id: 1, clips: [clip] }] },
      media: { 42: { audio: "audio/42.wav", channels: 6 } },
      variants: {},
      name: "Theme",
      position: 4,
      open: true,
      onToggleOpen() {},
      onSeek: (s) => seeks.push(s),
      listen() {},
      loop() {},
      openDownload: (selection) => requests.push(selection),
    }),
  );
  const all = [];
  const walk = (node) => (all.push(node), node.children.forEach(walk));
  walk(section);
  const bar = all.find((n) => n.className === "clip");
  assert.equal(bar.style.left, "25%");
  assert.equal(bar.style.width, "50%");
  assert.equal(all.find((n) => n.className === "playhead").style.left, "50%");
  const lane = all.find((n) => n.className === "lane");
  lane.getBoundingClientRect = () => ({ left: 0, width: 100 });
  lane.onclick({ clientX: 25 });
  assert.deepEqual(seeks, [2]);
  await all.find((n) => n.textContent === "↓").onclick();
  assert.deepEqual(requests, [{ name: "Theme - 42", path: "audio/42.wav", channels: 6 }]);
});
