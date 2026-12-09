import test from "node:test";
import assert from "node:assert/strict";
import { memoryStorage } from "../../helpers/memory-storage.js";
import { prefs } from "../../../src/state/prefs.ts";
import { PANE_OPEN_KEY, PANE_TAB_KEY, versionsPaneState } from "../../../src/state/versions-pane-state.ts";

test("the Versions pane starts closed on This cue, or as it was left", () => {
  const fresh = versionsPaneState(prefs(memoryStorage()));
  assert.deepEqual([fresh.open, fresh.tab], [false, "cue"]);
  const store = prefs(memoryStorage());
  store.set(PANE_OPEN_KEY, "1");
  store.set(PANE_TAB_KEY, "shared");
  const saved = versionsPaneState(store);
  assert.deepEqual([saved.open, saved.tab], [true, "shared"]);
  store.set(PANE_TAB_KEY, "bogus");
  assert.equal(versionsPaneState(store).tab, "cue", "an unknown tab is ignored");
});

test("a tab's button opens the pane on it or closes it there; each change is remembered", () => {
  const store = prefs(memoryStorage());
  const panes = versionsPaneState(store);
  panes.toggle("shared");
  assert.deepEqual([panes.open, panes.tab], [true, "shared"]);
  panes.toggle("cue");
  assert.deepEqual([panes.open, panes.tab], [true, "cue"], "another tab switches");
  panes.toggle("cue");
  assert.deepEqual([panes.open, panes.tab], [false, "cue"], "the same tab closes");
  assert.deepEqual([store.get(PANE_OPEN_KEY), store.get(PANE_TAB_KEY)], ["0", "cue"]);
  assert.equal(panes.close(), false, "closed already");
  panes.toggle("cue");
  assert.equal(panes.close(), true);
  assert.equal(store.get(PANE_OPEN_KEY), "0");
  assert.equal(panes.selectTab("cue"), false);
  assert.equal(panes.selectTab("shared"), true);
  assert.equal(store.get(PANE_TAB_KEY), "shared");
});
