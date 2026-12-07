import test from "node:test";
import assert from "node:assert/strict";
import {
  isMixDirty,
  reassignLayer,
  setLevel,
  setMixMode,
  resetDraft,
  setTake,
  toggleMute,
  toggleSolo,
  mixSettings,
  selectedTakes,
} from "../public/mix-state.js";
import { TransportPosition } from "../public/transport.js";
test("repair moves edits to the selected layer while solo stays audition-only", () => {
  const draft = {
      levels: {},
      takes: {},
      mutes: [],
      sourceTracks: ["old"],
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
  setLevel(draft, "old", -6);
  setTake(draft, "old", "1");
  toggleMute(draft, "old");
  toggleMute(draft, "layer");
  reassignLayer(draft, "old", "layer");
  toggleSolo(solos, "layer");
  assert.deepEqual(draft, {
    master: 0,
    levels: { layer: -6 },
    takes: { layer: "1" },
    mutes: ["layer"],
    sourceTracks: [],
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

test("clearing a level override removes it from the draft so the mix is no longer dirty", () => {
  const draft = { levels: {}, takes: {}, mutes: [], master: 0, custom: true };
  setLevel(draft, "layer", -6);
  assert.equal(isMixDirty(draft, null), true);
  setLevel(draft, "layer", undefined);
  assert.deepEqual(draft.levels, {});
  assert.equal(isMixDirty(draft, null), false);
  setLevel(draft, null, 3);
  assert.equal(isMixDirty(draft, null), true);
  setLevel(draft, null, undefined);
  assert.equal(draft.master, 0);
  assert.equal(isMixDirty(draft, null), false);
});

test("first Custom edit inherits other levels and returning to Custom restores the draft", () => {
  const draft = {};
  resetDraft(draft);
  const original = () => ({ lead: -3, backing: -18 });
  setMixMode(draft, true, original);
  assert.deepEqual(draft.levels, original());
  setLevel(draft, "lead", -7);
  setMixMode(draft, false, original);
  setMixMode(draft, true, () => assert.fail("existing mix must survive a mode switch"));
  assert.deepEqual(draft.levels, { lead: -7, backing: -18 });
  resetDraft(draft);
  setMixMode(draft, true, () => ({ lead: -4, backing: -12 }));
  setLevel(draft, "lead", 0);
  assert.deepEqual(draft.levels, { lead: 0, backing: -12 });
});
