import test from "node:test";
import assert from "node:assert/strict";
import {
  setLevel,
  resetDraft,
  setTake,
  toggleMute,
  toggleSolo,
  mixSettings,
  selectedTakes,
} from "../../../src/catalog/mix-state.ts";
import { TransportPosition } from "../../../src/audio/transport.ts";
test("layer edits and audition solos feed the active mix", () => {
  const draft = {
      levels: {},
      takes: {},
      mutes: [],
      master: 0,
    },
    solos = new Set();
  const segment = {
    tracks: [
      {
        id: "layer",
        clips: [
          { audio: "a", trackID: "0" },
          { audio: "b", trackID: "1" },
        ],
      },
    ],
  };
  setLevel(draft, "layer", -6);
  setTake(draft, "layer", "1");
  toggleMute(draft, "layer");
  toggleSolo(solos, "layer");
  assert.deepEqual(draft, {
    master: 0,
    levels: { layer: -6 },
    takes: { layer: "1" },
    mutes: ["layer"],
  });
  assert.deepEqual(mixSettings(draft, true, solos).solos, ["layer"]);
  assert.deepEqual(mixSettings(draft, false, solos), {});
  assert.deepEqual(selectedTakes(segment, {}, draft, true), { layer: "1" });
  setTake(draft, "layer");
  assert.deepEqual(selectedTakes(segment, {}, draft, true), { layer: "0" });
  toggleMute(draft, "layer");
  toggleSolo(solos, "layer");
  assert.deepEqual(draft.mutes, []);
  assert.equal(solos.size, 0);
});
test("seeking during playback restarts at the requested offset; a paused seek just moves the cursor", () => {
  const cursor = new TransportPosition(),
    starts = [];
  cursor.seek(10, false, (at) => starts.push(at));
  assert.deepEqual(starts, []);
  assert.equal(cursor.elapsed(null, 30), 10);
  cursor.seek(12, true, (at) => starts.push(at));
  assert.deepEqual(starts, [12]);
  assert.equal(cursor.elapsed({ start: 30, offset: 12 }, 32), 14);
});

test("clearing a level override removes it from the draft and restores the master default", () => {
  const draft = { levels: {}, takes: {}, mutes: [], master: 0, custom: true };
  setLevel(draft, "layer", -6);
  setLevel(draft, "layer", undefined);
  assert.deepEqual(draft.levels, {});
  setLevel(draft, null, 3);
  setLevel(draft, null, undefined);
  assert.equal(draft.master, 0);
});

test("gain overrides can be released independently, including a 0 dB override", () => {
  const draft = {};
  resetDraft(draft);
  setLevel(draft, "lead", -7);
  setLevel(draft, "backing", 0);
  setLevel(draft, "lead", undefined);
  assert.deepEqual(draft.levels, { backing: 0 });
  resetDraft(draft);
  assert.deepEqual(draft.levels, {});
});
