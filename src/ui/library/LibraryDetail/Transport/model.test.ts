import test from "node:test";
import assert from "node:assert/strict";
import { showsSeekBar, transportPlayState } from "./model.ts";

test("transportPlayState: loop and part stops win over pause and play", () => {
  for (const [state, text] of [
    [{ looping: true, auditioning: true, running: true }, "■ Stop loop"],
    [{ auditioning: true, running: true }, "■ Stop part"],
    [{ running: true }, "❚❚ Pause"],
    [{}, "▶ Play"],
  ] as const)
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

test("a segment or an audition gets a seek bar; a loop does not", () => {
  assert.equal(showsSeekBar({ segment: true }), true);
  assert.equal(showsSeekBar({ auditioning: true }), true);
  assert.equal(showsSeekBar({ segment: true, looping: true }), false);
  assert.equal(showsSeekBar({}), false);
});
