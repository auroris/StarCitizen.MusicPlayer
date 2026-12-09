import test from "node:test";
import assert from "node:assert/strict";
import { removeX } from "./model.ts";

const pick = { at: 3, text: "Chosen: Finish", kind: "pick" };

test("a × names its removal, warns where the music would change, and asks to confirm when armed", () => {
  assert.deepEqual(removeX(pick, null, false), { text: "×", warn: false, label: "Remove this pick", title: "Remove this pick from the log" });
  const t = { substantial: true, note: "The music changes.", dropped: 0 };
  assert.deepEqual(removeX(pick, t, true), { text: "Remove?", warn: true, label: "Confirm: Remove this pick", title: "Remove this pick. The music changes. Click again to remove." });
});

test("before a trial, a line the music probably depends on warns; once tried, the trial decides", () => {
  const required = { ...pick, required: "open" as const };
  assert.equal(removeX(required, null, false).warn, true);
  assert.match(removeX(required, null, false).title, /may depend on it/);
  assert.equal(removeX(required, { substantial: false, note: "", dropped: 0 }, false).warn, false);
  assert.equal(removeX({ at: 1, text: "Waiting", kind: "waiting" }, null, false).title, "Cancel this waiting change");
});
