// The parts of music-session-needs.js a session test reaches only by luck:
// what a switch path reads at a wildcard branch, and which write of a setting
// is the one that set what was read.
import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "../../../src/music-logic/model.ts";
import { Needs } from "../../../src/music-logic/session/needs.ts";
import { sw } from "../../helpers/music-fixtures.js";

// TOP: G picks the branch; under A any H will do, under B, X has a branch of
// its own and the rest fall to the wildcard.
const nodes = {
  TOP: sw([["G", "State"], ["H", "State"]], [["A", 0, "PA"], ["B", "X", "PX"], ["B", 0, "PB"]]),
  PA: { type: "CAkMusicRanSeqCntr" },
  PX: { type: "CAkMusicRanSeqCntr" },
  PB: { type: "CAkMusicRanSeqCntr" },
};
const sync = (groups, parameters = {}) => ({ groups, parameters });
// A change logged as command `index`, made by `command`.
const write = (n, index, id, after, command, type = "group") =>
  n.written({ changes: [{ type, id, before: null, after }], source: { type: "command" } }, command, index, () => null, new Set());

test("a wildcard branch counts as read only where its node has branches for other values", () => {
  const n = new Needs({ nodes, settings: {} });
  const steps = (groups) => resolve("TOP", nodes, sync(groups), {}).steps;
  assert.deepEqual(steps({ G: "A", H: "Y" })[0].values, [["G", "A"], ["H", 0]], "the engine lists the wildcard");
  assert.deepEqual(n.reads(steps({ G: "A", H: "Y" })), [["G", "A"]], "nothing else for H under A");
  assert.deepEqual(n.reads(steps({ G: "B", H: "Y" })), [["G", "B"], ["H", null]], "Y fell through past X: H was read");
  assert.deepEqual(n.reads(steps({ G: "B", H: "X" })), [["G", "B"], ["H", "X"]]);
});

test("the writer of what was read is the last write that set it so, a write that left it so is none", () => {
  const n = new Needs({ nodes, settings: { switchGroups: { S: { parameter: "p", points: [[0, "lo"], [50, "hi"]] } } } });
  const keys = (g, v) => [...n.writer(g, v)];
  write(n, 0, "G", "A", { by: "start" });
  assert.deepEqual(keys("G", "A"), [], "the start-up ends the walk");
  write(n, 1, "G", "B", { by: "input", input: ["G"] });
  write(n, 2, "G", "A", { by: "input", input: ["G"] });
  assert.deepEqual(keys("G", "A"), ["i:2:G"]);
  assert.deepEqual(keys("G", "B"), ["i:1:G"], "what was read before, by the write before");
  assert.deepEqual(keys("G", null), ["i:2:G"], "a wildcard: the value in force");
  assert.deepEqual(keys("G", "Z"), [], "a value never set");
  // A parameter-driven switch: the first write that crossed into the value.
  write(n, 3, "p", 80, { by: "pick" }, "parameter");
  write(n, 4, "p", 90, { by: "input", input: ["p"] }, "parameter");
  assert.deepEqual(keys("S", "hi"), ["p:3"]);
  assert.deepEqual(keys("S", "lo"), [], "the parameter's default, never set by anyone");
});

test("a line's mark is the strongest of its commands'; an open mark never undoes a lock", () => {
  const n = new Needs({ nodes, settings: {} });
  const line = { kind: "input", input: "G", commands: [3] };
  n.attach(line);
  assert.equal("required" in line, false);
  n.mark("i:3:G", "open");
  assert.equal(line.required, "open");
  line.commands.push(4);
  n.attach(line);
  n.mark("i:4:G", "locked");
  n.mark("i:4:G", "open");
  assert.equal(line.required, "locked");
  n.mark("i:4:G", null);
  assert.equal(line.required, "open");
  n.mark("i:3:H", "locked");
  assert.equal(line.required, "open", "another input of the same command is another line's");
});
