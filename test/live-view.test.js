import test from "node:test";
import assert from "node:assert/strict";
import {
  optionIndex,
  typingTarget,
  fraction,
  playAction,
  layersLabel,
  timeLabel,
  newestFirst,
  optionsKey,
  currentIndex,
} from "../public/live-view.js";

test("number keys pick options 1-9 and ignore everything else", () => {
  assert.equal(optionIndex("1", 6), 0);
  assert.equal(optionIndex("6", 6), 5);
  assert.equal(optionIndex("7", 6), -1);
  assert.equal(optionIndex("0", 6), -1);
  assert.equal(optionIndex("a", 6), -1);
  assert.equal(optionIndex("10", 12), -1);
  assert.equal(typingTarget({ tagName: "SELECT" }), true);
  assert.equal(typingTarget({ tagName: "INPUT" }), true);
  assert.equal(typingTarget({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(typingTarget({ tagName: "BUTTON" }), false);
  assert.equal(typingTarget(null), false);
});

test("the main button begins, pauses or plays by phase", () => {
  assert.equal(playAction("setup").handler, "onBegin");
  assert.deepEqual(
    [playAction("playing").text, playAction("playing").handler],
    ["❚❚ Pause", "onPlayPause"],
  );
  assert.equal(playAction("paused").text, "▶ Play");
  assert.equal(playAction("stopped").handler, "onPlayPause");
});

test("times, progress and layers format compactly", () => {
  assert.equal(fraction(30, 120), 0.25);
  assert.equal(fraction(200, 120), 1);
  assert.equal(fraction(5, 0), 0);
  assert.equal(timeLabel(43.9, 128), "0:43 / 2:08");
  assert.equal(layersLabel({ total: 6, audible: 4 }), "4/6 layers");
  assert.equal(layersLabel({ total: 0, audible: 0 }), "");
});

test("the log shows newest first and keeps each entry's index", () => {
  const entries = [{ id: "a" }, { id: "b", state: "current" }, { id: "c" }];
  assert.deepEqual(
    newestFirst(entries).map((x) => [x.entry.id, x.index]),
    [
      ["c", 2],
      ["b", 1],
      ["a", 0],
    ],
  );
  assert.equal(currentIndex(entries), 1);
  assert.equal(currentIndex([{ state: "past" }]), -1);
});

test("choice buttons rebuild only when the options themselves change", () => {
  const options = [
    { id: "carry", label: "Carry on", detail: "" },
    { id: "c2", label: "Combat 2", detail: "next bar" },
  ];
  assert.equal(optionsKey(options), optionsKey(options.map((o) => ({ ...o }))));
  assert.notEqual(
    optionsKey(options),
    optionsKey([...options, { id: "qt", label: "Quantum", detail: "" }]),
  );
});
