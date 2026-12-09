import test from "node:test";
import assert from "node:assert/strict";
import { dbText, faderFill, faderMax, faderMin, faderReadout, snapToUnity } from "./model.ts";

test("a gain fader's range reaches its base, and a shown level above +12 dB", () => {
  assert.equal(faderMin(-6), -96);
  assert.equal(faderMin(-100), -100);
  assert.equal(faderMax(-6), 12);
  assert.equal(faderMax(18), 18);
  assert.equal(faderMax(-6, 20), 20);
  assert.equal(faderMax(-6, -Infinity), 12);
  assert.equal(faderFill(-42, -96, 12), "4px 50%, 4px 100%");
});

test("a pointer drag snaps to unity within 1 dB; keys do not", () => {
  assert.equal(snapToUnity(0.5, true), 0);
  assert.equal(snapToUnity(-1, true), 0);
  assert.equal(snapToUnity(1.5, true), 1.5);
  assert.equal(snapToUnity(0.5, false), 0.5);
});

test("the readout shows the applied gain, or the listener's setting with the applied gain beside it", () => {
  assert.equal(dbText(-Infinity), "−∞ dB");
  const base = { base: -6, resettable: true };
  assert.deepEqual(faderReadout({ db: -Infinity, manual: false, setting: -6, ...base }),
    { text: "−∞ dB", shown: -Infinity, highlighted: -6, title: "Click to reset to -6.0 dB" });
  assert.deepEqual(faderReadout({ db: -12, manual: true, setting: 18, ...base }),
    { text: "+18.0 dB", shown: 18, highlighted: 18, title: "Applied gain before master volume: -12.0 dB\nClick to reset to -6.0 dB" });
  assert.equal(faderReadout({ db: 18, manual: true, setting: 18, ...base }).title, "Click to reset to -6.0 dB");
  assert.equal(faderReadout({ db: 0, manual: false, setting: 0, base: 0, resettable: false }).title, "");
});
