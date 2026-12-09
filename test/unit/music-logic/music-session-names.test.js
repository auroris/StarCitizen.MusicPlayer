import test from "node:test";
import assert from "node:assert/strict";
import { eventLabel, segmentName, trackName } from "../../../src/music-logic/session/names.ts";
import { MusicSession } from "../../../src/music-logic/session/session.ts";
import { world } from "../../helpers/music-fixtures.js";
import { EVENTS } from "../../helpers/music-session-setup.js";

test("segments are named by their place among their container's segments", () => {
  const { nodes, segments } = world();
  assert.equal(segmentName(nodes, segments, "a1"), "Part 1 of 2");
  assert.equal(segmentName(nodes, segments, "a2"), "Part 2 of 2");
  assert.equal(segmentName(nodes, segments, "b1"), "Part 1", "an only segment");
  assert.equal(segmentName(nodes, segments, "nope"), "Part 1");
  // Children that are not segments do not count.
  nodes.PA.children.push("PB");
  assert.equal(segmentName(nodes, segments, "a2"), "Part 2 of 2");
});

test("events and tracks get readable names", () => {
  const names = new Map([["START", "Play_Global_Music"]]);
  assert.equal(eventLabel(names, "START"), "Play Global Music");
  assert.equal(eventLabel(names, "X"), "Game event");
  assert.equal(trackName("Battle", "Part 1"), "Battle · Part 1");
  assert.equal(trackName("", "Part 2 of 2"), "Music · Part 2 of 2");
});

test("the session names through the same helpers", () => {
  const c = new MusicSession({ host: {}, ...world(), events: EVENTS, label: (id) => (id === "PA" ? "Calm" : "") });
  assert.equal(c.eventLabel("SET_B"), "Set B");
  assert.equal(c.segmentName("a2"), "Part 2 of 2");
  assert.equal(c.trackName("PA", "a1"), "Calm · Part 1 of 2");
  assert.equal(c.trackName("PB", "b1"), "Music · Part 1");
});
