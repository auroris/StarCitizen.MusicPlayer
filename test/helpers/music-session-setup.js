// Shared set-up for the Music Logic session tests.
import assert from "node:assert/strict";
import { MusicSession } from "../../src/music-logic/session/session.ts";
import { RATE } from "../../src/music-logic/engine/engine.ts";
import { world } from "./music-fixtures.js";
import { FakeHost } from "./music-session-host.js";

export const EVENTS = [
  { id: "START", name: "Play_Global_Music" },
  { id: "SET_B", name: "Set_B" },
];
export async function setup(tweak, { host = new FakeHost(), before, ...options } = {}) {
  const w = world();
  tweak?.(w);
  const c = new MusicSession({ host, ...w, events: EVENTS, random: () => 0, ...options });
  before?.(c);
  // The host's clock in 0.1 s ticks, as a page refresh would drive it.
  const run = (to) => {
    for (; host.t < to - 1e-9; host.t = Math.round((host.t + 0.1) * 10) / 10) c.tick();
    host.t = to;
    c.tick();
  };
  await c.begin();
  return { c, host, run, at: () => host.t, set: (x) => (host.t = x) };
}
export const voicesOf = (host, id) => host.voices.filter((v) => v.id === id);
export const near = (a, b, msg, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, msg + ": " + a + " vs " + b);
export const logged = (c, re) => c.log.some((e) => re.test(e.text));
export const ids = (c) => c.entries.map((e) => e.segmentId);
export const game = (c, group, value) => c.inject({ type: "setState", group, value });
export const lane = (c, root = "MUSIC") => c.timeline.engine.lanes().find((l) => l.root === root);
export const main = (r) => r.items.find((x) => x.rel === 0 && x.kind === "segment");
// Audio time at which a session plays simulation time t.
export const audioOf = (c, t) => c.base + (t + c.epoch.offset) / RATE;
// F: a piece with an outro that leads on to another piece. K: one that loops.
const situation =
  (value) =>
  (extra = {}) => ({
    ...extra,
    before: (c) => {
      c.setCondition("G", value);
      extra.before?.(c);
    },
  });
export const finishWorld = situation("F"),
  loopWorld = situation("K");
