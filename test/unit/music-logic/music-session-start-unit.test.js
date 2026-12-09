// Start-up planning and Library handoffs (music-session-start.js), simulated
// without a session on the shared fixture catalog.
import test from "node:test";
import assert from "node:assert/strict";
import { Catalog } from "../../../src/music-logic/engine/catalog.ts";
import { MARGIN, RATE } from "../../../src/music-logic/engine/engine.ts";
import { arrival, handoffStart, libraryRoute, startCommands, startPlan } from "../../../src/music-logic/session/start.ts";
import { rule, setState, world } from "../../helpers/music-fixtures.js";

const sync = (groups) => ({ groups, parameters: {} });
function startOf(tweak) {
  const w = world();
  tweak?.(w);
  return { w, start: { catalog: new Catalog(w), nodes: w.nodes, event: "START", root: "MUSIC" } };
}
// START also sets G=B half a second in: start-up moves the music away from
// the situation the listener set.
const leavesEarly = (w) => {
  w.nodes.START.actions.push("s4");
  w.nodes.s4 = setState("G", "B", 500);
  w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = rule("PB", "Immediate");
};
// START's latest delayed action is at 5 s, so start-up is answered until 5.5 s.
const UNTIL = 5.5 * RATE;

test("the start commands: the event, then the start settings in the same batch", () => {
  const settings = { groups: { G: "A" }, parameters: { p: 1 } };
  const commands = startCommands("START", settings);
  assert.deepEqual(commands, [
    { type: "postEvent", event: "START", by: "start" },
    { type: "setGameSync", groups: { G: "A" }, parameters: { p: 1 }, by: "start" },
  ]);
  commands[1].groups.G = "B";
  assert.equal(settings.groups.G, "A", "copies of the settings");
});

test("nothing to keep when the listener set no group, or start-up leaves theirs alone", () => {
  const { start } = startOf();
  const plain = { keeps: [], hidden: null };
  assert.deepEqual(startPlan(start, 0, startCommands("START", sync({ G: "A" })), {}), plain, "nothing the listener set");
  assert.deepEqual(startPlan(start, 0, startCommands("START", sync({ G: "A" })), { G: "A" }), plain, "START's own value");
  assert.deepEqual(startPlan(start, 0, startCommands("START", sync({ G: "B" })), { G: "B" }), plain, "START sets G before the settings");
  assert.deepEqual(startPlan(start, 0, startCommands("START", sync({ G: null })), { G: null }), plain, "a cleared group is not kept");
});

test("a value start-up changes later is set again the moment it changes", () => {
  const { start } = startOf();
  // START sets H=X five seconds in.
  const plan = startPlan(start, 0, startCommands("START", sync({ G: "A", H: "Y" })), { H: "Y" });
  assert.deepEqual(plan, {
    keeps: [{ kind: "keep", at: 5 * RATE + 1, command: { type: "setGameSync", groups: { H: "Y" }, by: "keep" } }],
    hidden: null,
  });
});

test("a value set but not the listener's own is left to start-up", () => {
  const { start } = startOf();
  const plan = startPlan(start, 0, startCommands("START", sync({ G: "A", H: "Y" })), { G: "A" });
  assert.deepEqual(plan, { keeps: [], hidden: null });
});

test("where start-up moves the music first, it is set again once, and hidden until then", () => {
  const { start } = startOf(leavesEarly);
  const commands = startCommands("START", sync({ G: "A" }));
  assert.deepEqual(startPlan(start, 0, commands, { G: "A" }), {
    keeps: [{ kind: "keep", at: UNTIL, command: { type: "setGameSync", groups: { G: "A" }, by: "keep" } }],
    hidden: UNTIL,
  });
  assert.deepEqual(startPlan(start, 0, commands, {}), { keeps: [], hidden: null }, "unless the listener set nothing");
});

// Start-up without START's late action (H=X at 5 s): answered for 2 s, or
// until the start settings have settled. I follows game parameter P (High
// from 50), which moves by its authored ramp, `up` a second; the controller
// then moves up at its next cue, where ch1's cue sets G=B.
const driven = (up, tweak) => (w) => {
  w.nodes.START.actions = w.nodes.START.actions.filter((id) => id !== "s2" && id !== "s3");
  w.settings.switchGroups = { I: { parameter: "P", points: [[0, "Low"], [50, "High"]] } };
  w.settings.parameters = { P: 0 };
  w.settings.ramps = { P: { type: "SlewRate", up, down: up } };
  tweak?.(w);
};
// The controller's only way up is its cue 3 s in (3.05 s: it starts 50 ms in).
const lateCue = (w) => w.segments.get("cl").markers.AkMusicMarkerWwise.splice(2, 1);
const CUE = 3 * RATE + MARGIN;
const settings = { groups: { G: "A" }, parameters: { P: 100 } };
const keepA = (at) => ({ kind: "keep", at, command: { type: "setGameSync", groups: { G: "A" }, by: "keep" } });

test("start-up lasts until a parameter set at the start has arrived", () => {
  // P takes 5 s and reaches 50 at 2.5 s, after the 2 s start-up is otherwise
  // answered for: the controller's answer at its next cue is still start-up.
  const { start } = startOf(driven(20));
  assert.deepEqual(startPlan(start, 0, startCommands("START", settings), { G: "A" }), { keeps: [keepA(CUE + 1)], hidden: null });
  // Without a value to move to there is nothing to wait for.
  assert.deepEqual(startPlan(start, 0, startCommands("START", sync({ G: "A" })), { G: "A" }), { keeps: [], hidden: null });
});

test("start-up lasts until a logic controller has answered the start settings", () => {
  // P has arrived at 2 s, but the controller's move is still to come.
  const { start } = startOf(driven(50, lateCue));
  assert.deepEqual(startPlan(start, 0, startCommands("START", settings), { G: "A" }), { keeps: [keepA(CUE + 1)], hidden: null });
});

test("a start setting that takes too long to arrive is the game's from then on", () => {
  // P reaches 50 at 25 s: by then the game's logic drives the inputs.
  const { start } = startOf(driven(2));
  assert.deepEqual(startPlan(start, 0, startCommands("START", settings), { G: "A" }), { keeps: [], hidden: null });
});

test("a late answer that moves the music at once is hidden until start-up has settled", () => {
  const { start } = startOf(driven(50, (w) => {
    lateCue(w);
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = rule("PB", "Immediate");
  }));
  // Half a second after the controller's move, for its cues.
  const settled = CUE + RATE / 2;
  assert.deepEqual(startPlan(start, 0, startCommands("START", settings), { G: "A" }), { keeps: [keepA(settled)], hidden: settled });
});

test("arrival: where the first piece, or a chosen one, is first heard", () => {
  const { start } = startOf();
  const commands = startCommands("START", sync({ G: "A" })),
    plain = { keeps: [], hidden: null };
  // a1 begins 50 ms in with its lead-in; its entry cue is at time zero.
  assert.deepEqual(arrival(start, 0, commands, plain), { at: 2400, entered: 0, segment: "a1", first: true });
  // a2 follows a1 from its exit cue, its half-second lead-in before.
  assert.deepEqual(arrival(start, 0, commands, plain, "a2"), { at: 410400, entered: 434400, segment: "a2", first: false });
  assert.equal(arrival(start, 0, commands, plain, "b1"), null, "a piece the music never reaches");
});

test("arrival after a hidden start-up is the first piece entering from then on", () => {
  const { start } = startOf(leavesEarly);
  const commands = startCommands("START", sync({ G: "A" })),
    plan = startPlan(start, 0, commands, { G: "A" });
  const a = arrival(start, 0, commands, plan);
  assert.ok(a.entered >= plan.hidden);
  assert.deepEqual(a, { at: 362400, entered: 410400, segment: "a1", first: false });
});

test("a Library handoff starts where the piece comes up", () => {
  const { start } = startOf();
  const commands = startCommands("START", sync({ G: "A" }));
  assert.deepEqual(handoffStart(start, 0, commands, { G: "A" }, "a2"), {
    seed: 0,
    plan: { keeps: [], hidden: null },
    at: 410400,
    entered: 434400,
    segment: "a2",
  });
});

test("a handoff takes the first seed whose first piece is the one asked for", () => {
  const { start } = startOf();
  const commands = startCommands("START", sync({ G: "R" }));
  // PR picks one of r1..r3 at random: seeds 0 to 4 reach r2 only later, seed 5 starts on it.
  assert.deepEqual(handoffStart(start, 0, commands, { G: "R" }, "r2"), {
    seed: 5,
    plan: { keeps: [], hidden: null },
    at: 2400,
    entered: 0,
    segment: "r2",
  });
});

test("a seed wraps round at 32 bits", () => {
  const { start } = startOf();
  const commands = startCommands("START", sync({ G: "R" }));
  assert.equal(handoffStart(start, 0xffffffff, commands, { G: "R" }, "r1").seed, 0);
});

test("a piece that never comes up plays from the top, with nothing hidden", () => {
  const { start } = startOf();
  const commands = startCommands("START", sync({ G: "A", H: "Y" }));
  const missed = handoffStart(start, 3, commands, { H: "Y" }, "zz");
  assert.equal(missed.missed, true);
  assert.equal(missed.seed, 3);
  assert.equal(missed.plan.keeps.length, 1, "start settings are still kept");
  const hidden = startOf(leavesEarly);
  const h = handoffStart(hidden.start, 0, startCommands("START", sync({ G: "A" })), { G: "A" }, "b1");
  assert.deepEqual(h, { seed: 0, missed: true, plan: { keeps: [], hidden: null } }, "a plan that would hide start-up is dropped");
});

test("libraryRoute finds the start event and route that reach a piece", () => {
  const { w } = startOf();
  const route = libraryRoute(w.nodes, w.settings, [["START", "MUSIC"]], "b1", [sync({ G: "B" })]);
  assert.equal(route.event, "START");
  assert.equal(route.segmentId, "b1");
  assert.equal(route.target, "PB");
  assert.deepEqual(route.path, ["MUSIC", "PB"]);
  // A playlist that holds the piece counts; starts without music are passed over.
  const later = libraryRoute(w.nodes, w.settings, [["SILENT", null], ["START", "MUSIC"]], "a2", [sync({ G: "B" }), sync({ G: "A" })]);
  assert.deepEqual([later.event, later.target], ["START", "PA"]);
  assert.equal(libraryRoute(w.nodes, w.settings, [["START", "MUSIC"]], "zz", [sync({ G: "B" })]), null);
  assert.equal(libraryRoute(w.nodes, w.settings, [], "b1", [sync({ G: "B" })]), null);
});
