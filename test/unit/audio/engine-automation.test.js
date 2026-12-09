// How a voice's faders and filters move (src/audio/engine-automation.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { automate, clipAutomation, cutoffSweep, filterAutomation, moveFaders } from "../../../src/audio/engine-automation.ts";
import { Param } from "../../helpers/music-host-fakes.js";
import { cutoffHz } from "../../../src/audio/wwise.ts";

const point = (x, y, shape = "Linear") => ({ From: String(x), To: String(y), Interp: { label: shape } });
const auto = (index, label, points) => ({ uClipIndex: String(index), eAutoType: { label }, pArrayGraphPoints: { AkRTPCGraphPoint: points } });

test("a clip's automation is split into its gain envelopes and its filter offsets", () => {
  const node = { pItems: { AkClipAutomation: [auto(0, "FadeIn", []), auto(0, "LPF", []), auto(1, "Volume", []), auto(0, "FadeOut", [])] } };
  assert.deepEqual(clipAutomation(node, 0).map((a) => a.eAutoType.label), ["FadeIn", "FadeOut"]);
  assert.equal(filterAutomation(node, 0, "LPF"), node.pItems.AkClipAutomation[1]);
  assert.equal(filterAutomation(node, 1, "LPF"), undefined);
  assert.deepEqual(clipAutomation(undefined, 0), []);
});

test("cutoffSweep holds still without movement, and follows a clip's automation to its end", () => {
  const still = cutoffSweep({ name: "LPF", chain: [], when: 2, skip: 0 }, {}, 3, {}, {});
  assert.deepEqual(still, [[3, cutoffHz("LPF", 0), true]]);
  const f = { name: "LPF", chain: [], automation: auto(0, "LPF", [point(0, 0), point(4, 40)]), when: 2, skip: 1 };
  const sweep = cutoffSweep(f, {}, 2, {}, {});
  assert.equal(sweep.length, 31, "every 0.1 s up to the automation's last point");
  assert.deepEqual(sweep[0], [2, cutoffHz("LPF", 10), true], "a second into the automation");
  const [t, hz, jump] = sweep.at(-1);
  assert.ok(Math.abs(t - 5) < 1e-9 && jump === false);
  assert.equal(hz, cutoffHz("LPF", 40));
});

test("cutoffSweep adds a voice's Randomizer draws under any game sync", () => {
  const nodes = { t: { pProps: { AkPropBundle: { pID: { value: "2", label: "LPF" }, pValue: "10" } }, pRTPCMgr: { RTPC: { RTPCID: "P", rtpcType: { label: "GameParameter" }, ParamID: { value: "2", label: "LPF" }, pRTPCMgr: { AkRTPCGraphPoint: [{ From: "0", To: "0", Interp: { label: "Linear" } }, { From: "1", To: "30", Interp: { label: "Linear" } }] } } } } };
  const f = { name: "LPF", chain: ["t"], when: 0, skip: 0, offset: 12.5 };
  assert.deepEqual(cutoffSweep(f, {}, 1, nodes, {}), [[1, cutoffHz("LPF", 22.5), true]]);
  assert.deepEqual(cutoffSweep(f, { parameters: { P: 1 } }, 2, nodes, {}), [[2, cutoffHz("LPF", 52.5), true]], "retuned, it keeps them");
  assert.deepEqual(cutoffSweep({ ...f, offset: undefined }, {}, 1, nodes, {}), [[1, cutoffHz("LPF", 10)]].map((p) => [...p, true]), "none drawn");
});

test("moveFaders sends each fader the moves a game sync change makes", () => {
  const calls = [],
    fader = { follow: (...a) => calls.push(["follow", ...a]), set: (...a) => calls.push(["set", ...a]) };
  const path = [[1, 0.5], [2, 1]];
  moveFaders({ id: "s", faders: new Map([["x", fader]]) }, { nodes: {}, settings: {}, before: {}, next: {}, now: 1, origin: 0, glidePath: (id) => (id === "x" ? path : null) });
  assert.deepEqual(calls, [["follow", path, 1]], "a glide is followed");
  moveFaders({ id: "s" }, { nodes: {}, settings: {}, before: {}, next: {}, now: 1, origin: 0 });
});

test("automate holds what a gain was doing and takes over from the points", () => {
  const p = new Param();
  p.setValueAtTime(1, 0);
  p.linearRampToValueAtTime(0, 5);
  automate(p, [[2, 0.5, true], [3, 1, false]], 1);
  assert.deepEqual(p.events, [["set", 1, 0], ["set", 0.5, 2], ["ramp", 1, 3]]);
});
