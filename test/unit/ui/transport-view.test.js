import test from "node:test";
import assert from "node:assert/strict";
import { transportPlayState, transportView } from "../../../src/ui/library/transport-view.ts";
import { withFakeDom } from "../../helpers/fake-dom.js";

test("transportPlayState: loop and part stops win over pause and play", () => {
  for (const [state, text] of [
    [{ looping: true, auditioning: true, running: true }, "■ Stop loop"],
    [{ auditioning: true, running: true }, "■ Stop part"],
    [{ running: true }, "❚❚ Pause"],
    [{}, "▶ Play"],
  ])
    assert.equal(transportPlayState(state).text, text, JSON.stringify(state));
  assert.deepEqual(transportPlayState({}), {
    text: "▶ Play",
    title: "Play / Pause (Space)",
    disabled: false,
  });
  assert.deepEqual(transportPlayState({ audioAvailable: false, running: true }), {
    text: "❚❚ Pause",
    title: "Playback requires the matching game installation.",
    disabled: true,
  });
});

const selected = { name: "MUS_Nyx", locations: new Set(["Nyx", "Delamar"]) };

test("transportView shows the cue, its places and a seek bar for a segment", () =>
  withFakeDom(() => {
    const seeks = [];
    const { root, update } = transportView(selected, { durationMs: 90000 }, {
      position: 30,
      running: true,
      looping: false,
      onShowTracks() {},
      onToggle() {},
      onStop() {},
      onSeek: (s) => seeks.push(s),
      onDownload() {},
    });
    assert.equal(root.querySelector("h2").textContent, "MUS_Nyx");
    assert.equal(root.querySelector(".kicker").textContent, "Nyx · Delamar");
    assert.equal(root.querySelector(".sidebar-restore-btn").title, "Show track list (Ctrl+B)");
    const play = root.querySelector(".play-btn");
    assert.equal(play.textContent, "❚❚ Pause");
    assert.equal(play.disabled, false);
    assert.ok(root.querySelector("#seek"), "a seek bar while a segment is loaded");
    assert.equal(root.querySelector(".time").textContent, "0:30 / 1:30");
    update(45, 90);
    assert.equal(root.querySelector(".time").textContent, "0:45 / 1:30");
    assert.equal(root.querySelector(".transport-actions").textContent, "↓ Export track");
  }));

test("transportView without audio disables playback; a loop shows a plain clock", () =>
  withFakeDom(() => {
    const { root, update } = transportView({ name: "X", locations: new Set() }, null, {
      audioAvailable: false,
      position: 5,
      duration: 20,
      looping: true,
    });
    const play = root.querySelector(".play-btn");
    assert.equal(play.textContent, "■ Stop loop");
    assert.equal(play.disabled, true);
    assert.equal(root.querySelector('[aria-label="Stop"]').disabled, true);
    assert.equal(play.title, "Playback requires the matching game installation.");
    assert.equal(root.querySelector(".kicker"), null);
    assert.equal(root.querySelector(".transport-actions").children.length, 0, "no download");
    assert.equal(root.querySelector("#seek"), null);
    assert.equal(root.querySelector(".seek-spacer").textContent, "Looping embedded region");
    assert.equal(update(6, 20), true);
    assert.equal(root.querySelector(".time").textContent, "0:06 / 0:20");
  }));
