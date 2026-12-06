import test from "node:test";
import assert from "node:assert/strict";
import { typingTarget } from "../public/ui.js";
import { gameSyncView } from "../public/game-sync-view.js";

test("player shortcuts yield to text entry but not to rows, checkboxes or sliders", () => {
  const input = (type) => ({ tagName: "INPUT", type });
  for (const type of ["text", "search", "number", ""])
    assert.equal(typingTarget(input(type)), true, type);
  // Track and version rows are radios; clicking one must not disable [ and ].
  for (const type of ["radio", "checkbox", "range"])
    assert.equal(typingTarget(input(type)), false, type);
  assert.equal(typingTarget({ tagName: "TEXTAREA" }), true);
  assert.equal(typingTarget({ tagName: "SELECT" }), true);
  assert.equal(typingTarget({ tagName: "BUTTON" }), false);
  assert.equal(typingTarget({ tagName: "BODY" }), false);
  assert.equal(typingTarget(null), false);
});

test("gameSyncView checks Music Logic eligibility with initial sync when a segment has no controls", () => {
  const sync = { groups: { g1: "s1" }, parameters: {} };
  let seen = null;
  const result = gameSyncView(
    { id: "seg", tracks: [] },
    {
      nodes: { seg: {} },
      settings: {},
      sync,
      onChange: () => {},
      onPlayInMusicLogic: () => {},
      canPlayInMusicLogic: (s) => {
        seen = s;
        return false;
      },
    },
  );
  assert.equal(result, null);
  assert.equal(seen, sync);
});
