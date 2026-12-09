import test from "node:test";
import assert from "node:assert/strict";
import { withFakeDom } from "../../helpers/fake-dom.js";
import { typingTarget } from "../../../src/ui/primitives/ui.ts";
import { gameSyncView } from "../../../src/ui/library/game-sync-view.ts";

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

test("gameSyncView checks Music Logic eligibility with initial sync when a segment has no controls", () => withFakeDom(() => {
  const sync = { groups: { g1: "s1" }, parameters: {} };
  let seen = null;
  const { root, setCustom } = gameSyncView(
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
  assert.equal(root.querySelector(".game-sync-head").lastChild.textContent, "Reset");
  assert.equal(root.querySelector(".game-sync-fields"), null);
  assert.equal(seen, sync);
  const note = root.querySelector(".game-sync-note");
  assert.equal(note.hidden, false);
  setCustom(true);
  assert.equal(note.hidden, true);
}));
