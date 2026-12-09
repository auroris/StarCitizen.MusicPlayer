import test from "node:test";
import assert from "node:assert/strict";
import { trackRow } from "./model.ts";
import type { LibraryCue } from "../../../../catalog/library.ts";

const cue = (id: string, name: string, choices = ["a"], more = {}) =>
  ({ id, name, locations: new Set(), choices, ...more }) as unknown as LibraryCue;

test("a row shows the cue's cleaned name, its full name as the tooltip, and no badges where there are none", () => {
  assert.deepEqual(trackRow(cue("nyx", "MUS_Nyx_Calm")), { name: "Nyx Calm", detail: null, title: "MUS_Nyx_Calm", badges: [] });
});

test("badges say what a comparison found new, then how many versions the cue has", () => {
  const { badges } = trackRow(cue("nyx", "MUS_Nyx_Calm", ["a", "b", "c"]), { newCue: true, recordings: [11, 12] });
  assert.deepEqual(badges, [
    { text: "New cue" },
    { text: "+2 rec", title: "New recordings: 11, 12" },
    { text: "3v", title: "3 versions in this cue" },
  ]);
});

test("a recording's row says which recording it is and how much the music uses", () => {
  const row = trackRow(cue("rec::123", "Recording 4 · Ambience", ["a"], { usedSeconds: 1.5, duration: 61.4 }));
  assert.deepEqual([row.name, row.detail, row.title], ["Recording 4", "123 · 1.50 s used of 1:01", "Recording 4 · Ambience\n123 · 1.50 s used of 1:01"]);
});
