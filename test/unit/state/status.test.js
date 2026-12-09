import test from "node:test";
import assert from "node:assert/strict";
import { effect } from "@preact/signals-core";
import { createStatus } from "../../../src/state/status.ts";

test("the status line says each text, a repeat included", () => {
  const status = createStatus();
  const shown = [];
  const stop = effect(() => shown.push(status.said.value.text));
  status.say("Playing");
  status.say("Playing");
  status.say("Paused");
  stop();
  assert.deepEqual(shown, ["", "Playing", "Playing", "Paused"]);
  assert.equal(status.text.value, "Paused");
});
