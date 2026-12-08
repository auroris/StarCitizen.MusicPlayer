// Insert effects on music objects: which a track plays through after
// inheritance (wwise.js effectSlots), the nodes each plug-in becomes
// (engine-effects.js) and how a Player voice plays them (engine.js).
import test from "node:test";
import assert from "node:assert/strict";
import { PLUGINS, effectSlots, effectValue, syncControls } from "../public/wwise.js";
import { BAND_TYPES, effectChain, eqNodes, flangerMix, flangerNodes, flangerTaps, gainNodes } from "../public/engine-effects.js";
import { Player } from "../public/engine.js";
import { MusicHost } from "../public/music-host.js";
import { fromSeconds as S } from "../public/music-engine.js";
import { amplitude } from "../public/wwise.js";
import { world } from "./helpers/music-fixtures.js";
import { FakeOfflineContext, fakeAudio } from "./helpers/music-host-fakes.js";

const near = (a, b, msg, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, msg + ": " + a + " vs " + b);
const label = (value, text) => ({ value: String(value), label: text });
const slot = (fxID, o = {}) => ({ uFXIndex: "0", fxID, bBypass: "0", bShareSet: "0", bRendered: "0", ...o });
const fxList = (override, slots = []) => ({
  NodeInitialFxParams: {
    bIsOverrideParentFX: String(override), uNumFx: String(slots.length),
    ...(slots.length && { bBypassAll: "0", pFXChunk: { FXChunk: slots.length === 1 ? slots[0] : slots } }),
  },
});
const curve = (rtpc, param, points, accum = "Additive", scaling = "None") => ({
  RTPC: {
    RTPCID: rtpc, rtpcType: label(0, "GameParameter"), rtpcAccum: { label: accum },
    ParamID: label(param, "PluginParameter"), eScaling: { label: scaling },
    pRTPCMgr: { AkRTPCGraphPoint: points.map(([From, To, Interp = "Linear"]) => ({ From: String(From), To: String(To), Interp: { label: Interp } })) },
  },
});
const band = (type, gain, freq, q = 1, on = 1) => ({
  eFilterType: label(type, "?"), fGain: String(gain), fFrequency: String(freq), fQFactor: String(q), bOnOff: String(on),
});
const eq = (bands, o = {}) => ({
  type: "CAkFxCustom", fxID: label(PLUGINS.eq, "Wwise Parametric EQ"),
  AkParameterEQFXParams: { Band: { EQModuleParams: bands }, fOutputLevel: "0.0", bProcessLFE: "1" }, ...o,
});
const gain = (db) => ({ type: "CAkFxCustom", fxID: label(PLUGINS.gain, "Wwise Gain"), AkGainFXParams: { fFullbandGain: String(db), fLFEGain: "0.0" } });
// A made-up flanger: 0.5 ms, feed-forward only unless `fback`, an LFO at
// 0.25 Hz, half wet; its mix rises by 40 as parameter AIR falls to 0.
const flanger = (o = {}) => ({
  type: "CAkFxShareSet", fxID: label(PLUGINS.flanger, "Wwise Flanger"),
  AkFlangerFXParams: {
    "NonRTPC.fDelayTime": "0.5", "RTPC.fDryLevel": "1.0", "RTPC.fFfwdLevel": "1.0", "RTPC.fFbackLevel": String(o.fback ?? 0),
    "RTPC.fModDepth": "50.0", "RTPC.modParams.lfoParams.fFrequency": "0.25", "RTPC.modParams.lfoParams.eWaveform": label(0, "Sine"),
    "RTPC.modParams.phaseParams.fPhaseOffset": String(o.phase ?? 90), "RTPC.fOutputLevel": String(o.output ?? 0),
    "RTPC.fWetDryMix": String(o.mix ?? 50), "NonRTPC.bEnableLFO": "1",
  },
  pRTPCMgr: curve("AIR", 1, [[0, 40], [1, 0, "Constant"], [10, 0]]),
});

// ── Which effects a track plays through ──────────────────────────────────

test("a track plays through the list of the nearest object that overrides its parent's", () => {
  const nodes = {
    TOP: fxList(1, [slot("FX")]),
    SEG: { parent: ["TOP"] },
    T1: { parent: ["SEG"] },
    T2: { parent: ["SEG"], ...fxList(1) },
    T3: { parent: ["SEG"], ...fxList(1, [slot("G")]) },
    FX: eq([]), G: gain(1),
  };
  assert.deepEqual(effectSlots("T1", nodes), [{ owner: "TOP", slot: "0", id: "FX" }], "inherited from above");
  assert.deepEqual(effectSlots("T2", nodes), [], "an empty list of its own drops its parent's");
  assert.deepEqual(effectSlots("T3", nodes), [{ owner: "T3", slot: "0", id: "G" }], "its own replaces its parent's");
  assert.deepEqual(effectSlots("T1", { ...nodes, TOP: { NodeInitialFxParams: { ...nodes.TOP.NodeInitialFxParams, bIsOverrideParentFX: "0" } } }), [],
    "a list without the override flag is not used");
  assert.deepEqual(effectSlots("T1", nodes, ["T1", "TOP"]), [{ owner: "TOP", slot: "0", id: "FX" }], "along the chain given");
});

test("bypassed, rendered and missing slots are left out; the rest play in slot order", () => {
  const nodes = {
    SEG: fxList(1, [
      slot("C", { uFXIndex: "4" }),
      slot("A", { uFXIndex: "0", bShareSet: "1" }),
      slot("B", { uFXIndex: "1", bBypass: "1" }),
      slot("0", { uFXIndex: "2", bRendered: "1" }),
      slot("GONE", { uFXIndex: "3" }),
    ]),
    A: eq([]), B: eq([]), C: gain(1),
  };
  assert.deepEqual(effectSlots("SEG", nodes).map((s) => s.id), ["A", "C"]);
  nodes.SEG.NodeInitialFxParams.bBypassAll = "1";
  assert.deepEqual(effectSlots("SEG", nodes), [], "bypass-all");
  const rendered = { SEG: fxList(1, [slot("0", { bRendered: "1" })]), T: { parent: ["SEG"] } };
  assert.deepEqual(effectSlots("T", rendered), [], "baked into the recording: nothing to apply");
});

test("an effect parameter adds its curves at the parameters' values, held where the accumulation says", () => {
  const fx = { pRTPCMgr: [curve("P", 6, [[0, 0], [10, 10]]), curve("Q", 7, [[0, 3], [1, 3]], "Exclusive"), curve("P", 8, [[0, 2], [10, 2]], "Multiply")] };
  assert.equal(effectValue(fx, 6, 1, { parameters: { P: 5 } }), 6, "additive");
  assert.equal(effectValue(fx, 7, 1, {}), 3, "exclusive replaces");
  assert.equal(effectValue(fx, 8, 4, {}), 8, "multiply");
  assert.equal(effectValue(fx, 9, 4, {}), 4, "no curve: the setting");
  const db = { pRTPCMgr: curve("M", 1, [[-72, 0], [12, -0.5]], "Additive", "dB") };
  near(effectValue(db, 1, 0, { parameters: { M: 12 } }), 20 * Math.log10(0.5), "a dB curve stores gain - 1");
});

// ── Nodes ────────────────────────────────────────────────────────────────

test("a parametric EQ is a filter for each band that is on, in band order", () => {
  const ctx = new FakeOfflineContext(2, 1, 48000);
  const fx = eq([band(4, -13, 103), band(6, -2.5, 150, 1), band(5, 0, 12000, 1, 0)], { AkParameterEQFXParams: { Band: { EQModuleParams: [band(4, -13, 103), band(6, -2.5, 150, 1), band(0, 0, 9000, 2), band(5, 3, 8000, 1, 0)] }, fOutputLevel: "-6.0" } });
  const e = eqNodes(ctx, fx);
  assert.deepEqual(ctx.filters.map((f) => [f.type, f.frequency.value, f.gain.value]), [["lowshelf", 103, -13], ["peaking", 150, -2.5], ["lowpass", 9000, 0]]);
  assert.equal(ctx.filters[1].Q.value, 1, "a peak's Q as it is");
  near(ctx.filters[2].Q.value, 20 * Math.log10(2), "a low-pass filter's Q in dB");
  assert.equal(e.input, ctx.filters[0]);
  assert.deepEqual(ctx.filters[0].outputs, [ctx.filters[1]]);
  assert.deepEqual(ctx.filters[1].outputs, [ctx.filters[2]]);
  near(e.output.gain.value, amplitude(-6), "the output level last");
  assert.deepEqual(e.params, [], "nothing moves it");
  assert.deepEqual(BAND_TYPES, ["lowpass", "highpass", "bandpass", "notch", "lowshelf", "highshelf", "peaking"]);
});

test("an EQ band at 0 dB is left out unless a curve moves its gain, which it then follows", () => {
  const ctx = new FakeOfflineContext(2, 1, 48000);
  assert.equal(eqNodes(ctx, eq([band(6, 0, 1000), band(4, 0, 80)])), null, "flat: no nodes");
  // Band 1's gain is parameter 6, band 2's frequency 12 (inferred).
  const fx = eq([band(4, 0, 80), band(6, 0, 200), band(5, -3, 4500)], {
    pRTPCMgr: [curve("W", 6, [[-72, 0], [12, 0.5]], "Additive", "dB"), curve("W", 12, [[-72, 0], [12, 500]])],
  });
  const e = eqNodes(ctx, fx);
  assert.deepEqual(ctx.filters.map((f) => f.type), ["peaking", "highshelf"]);
  assert.equal(e.params.length, 2);
  assert.equal(e.params[0].param, ctx.filters[0].gain);
  assert.equal(e.params[0].value({ parameters: { W: -72 } }), 0);
  near(e.params[0].value({ parameters: { W: 12 } }), 20 * Math.log10(1.5), "the curve's gain");
  assert.equal(e.params[1].param, ctx.filters[1].frequency);
  assert.equal(e.params[1].value({ parameters: { W: 12 } }), 5000);
});

test("a Gain effect is its full-band gain in dB; at 0 dB it is no node", () => {
  const ctx = new FakeOfflineContext(2, 1, 48000);
  near(gainNodes(ctx, gain(1)).output.gain.value, amplitude(1), "+1 dB");
  assert.equal(gainNodes(ctx, gain(0)), null);
});

test("the flanger's comb unrolls its feedback into taps until they fade", () => {
  assert.deepEqual(flangerTaps(1, 1, 0), [1, 1], "feed-forward only: one delayed tap");
  const taps = flangerTaps(1, 1, 0.6);
  near(taps[1], 1.6, "dry · fb + ff");
  near(taps[2], 0.96, "then each × fb");
  assert.equal(taps.length, 11, "until under 1 %");
  assert.ok(Math.abs(taps.at(-1)) >= 0.01);
  near(taps.reduce((a, b) => a + b, 0), 5, "the comb's low-frequency gain, (dry + ff) / (1 - fb)", 0.05);
  assert.equal(flangerTaps(1, 1, 0.999).length, 17, "no more than 16 delayed taps");
});

test("a flanger is a dry path and delayed taps swept by one LFO, crossfaded by its mix", () => {
  const ctx = new FakeOfflineContext(2, 1, 48000);
  const e = flangerNodes(ctx, flanger({ output: -6 }), undefined, 2, 9);
  assert.equal(ctx.delays.length, 1);
  near(ctx.delays[0].delayTime.value, 0.0005, "the set delay");
  const [lfo] = ctx.oscillators;
  assert.equal(lfo.frequency.value, 0.25);
  assert.deepEqual([lfo.when, lfo.stopped], [2, 9], "from the voice's start to its end");
  near(lfo.wave.real[1], 1, "a phase of 90° starts the sine at its top");
  near(lfo.wave.imag[1], 0, "cos 90°");
  assert.equal(lfo.wave.options.disableNormalization, true);
  const swing = lfo.outputs[0];
  near(swing.gain.value, 0.00025, "half the delay either way, by the depth");
  assert.deepEqual(swing.outputs, [ctx.delays[0].delayTime]);
  near(e.output.gain.value, amplitude(-6), "output level");
  const [dry, wet] = e.params;
  assert.deepEqual([dry.param.value, wet.param.value], [0.5, 0.5]);
  assert.equal(wet.value({ parameters: { AIR: 1 } }), 0.5);
  near(wet.value({ parameters: { AIR: 0 } }), 0.9, "AIR at 0 adds 40");
  near(dry.value({ parameters: { AIR: 0 } }), 0.1);
});

test("the flanger's wet mix follows its game parameter, held at 100 %", () => {
  const fx = flanger({ mix: 60 });
  assert.equal(flangerMix(fx, 60, { parameters: { AIR: 1 } }), 0.6);
  assert.equal(flangerMix(fx, 60, { parameters: { AIR: 0 } }), 1, "60 + 40, no more than all wet");
  assert.equal(flangerMix(fx, 60, {}, { parameters: { AIR: 0.5 } }), 0.8, "the parameter's default");
});

test("a chain links its effects in slot order and leaves out what it cannot play", () => {
  const ctx = new FakeOfflineContext(2, 1, 48000);
  const c = effectChain(ctx, [{ key: "a", fx: gain(1) }, { key: "b", fx: { fxID: label(8323075, "?") } }, { key: "c", fx: eq([band(6, -3, 500)]) }]);
  assert.deepEqual(c.input.outputs, [ctx.filters[0]]);
  assert.equal(c.output, ctx.filters[0]);
  assert.equal(effectChain(ctx, [{ key: "b", fx: { fxID: label(8323075, "?") } }]), null);
});

// ── A Player's voices ────────────────────────────────────────────────────

// world()'s b1 with a second track: its playlist PB carries a flanger, which
// tb1 inherits and tb1x drops with an empty list of its own.
function flanged() {
  const w = world();
  const b1 = w.segments.get("b1");
  b1.tracks.push({ ...b1.tracks[0], id: "tb1x" });
  Object.assign(w.nodes, { PB: { ...w.nodes.PB, ...fxList(1, [slot("FL", { bShareSet: "1" })]) }, tb1x: fxList(1), FL: flanger() });
  return w;
}
function counting(ctx) {
  const made = {};
  for (const name of ["createGain", "createBiquadFilter", "createDelay", "createOscillator"]) {
    const make = ctx[name].bind(ctx);
    ctx[name] = (...args) => ((made[name] = (made[name] ?? 0) + 1), make(...args));
  }
  return made;
}
function offlinePlayer(w) {
  const player = new Player(w.media, w.nodes, fakeAudio());
  player.ctx = new FakeOfflineContext(2, 48000 * 20, 48000);
  return player;
}
const play = (player, w, at = 1) => player.schedule(player.prepare(w.segments.get("b1"), { tb1: "0", tb1x: "0" }), at, 0, 0, {});
// Where a layer's input leads.
const downstream = (layer) => layer.input.outputs[0];

test("an effect on an ancestor reaches the tracks that inherit it and not those that override", () => {
  const w = flanged(),
    player = offlinePlayer(w);
  const v = play(player, w);
  const inherits = v.layers.get("tb1"),
    overrides = v.layers.get("tb1x");
  assert.notEqual(inherits.out, inherits.input, "tb1 plays through the flanger");
  assert.deepEqual(downstream(inherits).outputs.length, 3, "into its dry path and its two taps");
  assert.equal(overrides.out, overrides.input, "tb1x feeds its faders directly");
  assert.deepEqual(overrides.input.outputs, [overrides.automatic]);
  assert.deepEqual(inherits.out.outputs, [inherits.automatic], "the effect feeds the track's faders");
  assert.equal(player.ctx.oscillators.length, 1);
});

test("tracks without effects get no nodes for them", () => {
  const plain = world(),
    a = offlinePlayer(plain),
    made = counting(a.ctx);
  a.schedule(a.prepare(plain.segments.get("b1"), { tb1: "0" }), 1, 0, 0, {});
  const w = world();
  w.nodes.SOMEWHERE_ELSE = { ...fxList(1, [slot("FL")]) };
  w.nodes.FL = flanger();
  const b = offlinePlayer(w),
    alsoMade = counting(b.ctx);
  const v = b.schedule(b.prepare(w.segments.get("b1"), { tb1: "0" }), 1, 0, 0, {});
  assert.deepEqual(alsoMade, made, "the same nodes as with no effects anywhere");
  assert.equal(v.modulation.size, 0);
  assert.ok(!made.createDelay && !made.createOscillator);
});

test("tracks under the same effect share its LFO; each has its own comb", () => {
  const w = flanged();
  delete w.nodes.tb1x.NodeInitialFxParams;
  const player = offlinePlayer(w);
  const v = play(player, w);
  assert.equal(player.ctx.oscillators.length, 1, "one LFO for the voice");
  assert.equal(player.ctx.delays.length, 2, "a delay per track");
  assert.deepEqual([...v.modulation.keys()], ["PB|0"]);
  const [swing] = player.ctx.oscillators[0].outputs.filter((g) => g.outputs.length);
  assert.deepEqual(swing.outputs, player.ctx.delays.map((d) => d.delayTime), "sweeping both");
  play(player, w, 5);
  assert.equal(player.ctx.oscillators.length, 2, "another voice, an LFO of its own");
});

test("the flanger's mix follows the game parameter through changes of game sync", () => {
  const w = flanged(),
    player = offlinePlayer(w);
  player.settings = { parameters: { AIR: 1 } };
  const v = play(player, w);
  const params = v.filters.filter((f) => f.effect);
  assert.equal(params.length, 2, "dry and wet, retuned with the filters");
  const wet = params[1].param,
    last = () => wet.events.at(-1)[1];
  assert.equal(last(), 0.5, "the default sync: half wet");
  player.ctx.currentTime = 2;
  player.gameSync({ groups: {}, parameters: { AIR: 0 } });
  near(last(), 0.9, "in vacuum");
  assert.equal(wet.events.at(-1)[2], 2, "from the change on");
  // A parameter gliding there moves it along the glide.
  player.gameSync({ groups: {}, parameters: { AIR: 1 }, glides: { AIR: { from: 0, to: 1, start: 3, end: 4, curve: "Linear" } } });
  const points = wet.events.filter(([, , t]) => t >= 3);
  assert.ok(points.length > 5, "a sweep");
  near(points.at(-1)[1], 0.5, "back to half wet by the glide's end");
});

test("ending a voice stops its LFOs", () => {
  const w = flanged(),
    player = offlinePlayer(w);
  const v = play(player, w);
  const [lfo] = player.ctx.oscillators;
  assert.equal(lfo.stopped, v.end, "scheduled to stop with the voice");
  player.voices.add(v);
  player.end(v);
  assert.equal(lfo.stopped, 0, "stopped at once");
  assert.ok(!player.voices.has(v));
});

test("an EQ's band gain follows its curve in the Library's game state controls", () => {
  const w = world();
  Object.assign(w.nodes, {
    b1: { ...w.nodes.b1, ...fxList(1, [slot("EQ")]) },
    EQ: eq([band(4, 0, 80)], { pRTPCMgr: curve("WEAPONS", 1, [[-72, 0], [12, -0.4]], "Additive", "dB") }),
    G: gain(2),
  });
  w.nodes.G.pRTPCMgr = curve("VOLUME_OPTION", 0, [[0, -1], [100, 0]], "Additive", "dB");
  const controls = syncControls(w.segments.get("b1"), w.nodes, { parameters: { WEAPONS: -72 } });
  assert.deepEqual(controls.parameters.map((p) => [p.id, p.min, p.max, p.initial]), [["WEAPONS", -72, 12, -72]]);
  w.nodes.b1.NodeInitialFxParams.pFXChunk.FXChunk = [slot("EQ"), slot("G", { uFXIndex: "1" })];
  w.nodes.b1.NodeInitialFxParams.uNumFx = "2";
  assert.deepEqual(syncControls(w.segments.get("b1"), w.nodes, {}).parameters.map((p) => p.id), ["WEAPONS"], "a Gain effect's curves are not followed");
});

test("offline renders play the effects as live playback does", async () => {
  const w = flanged();
  const player = offlinePlayer(w);
  const host = new MusicHost({ player, ...w, seed: 1, onError: (e) => { throw e; } });
  const made = [];
  class Recorder extends Player {
    constructor(...args) {
      super(...args);
      made.push(this);
    }
  }
  const v = { id: "v1", lane: "l1", root: "MUSIC", kind: "segment", role: "start", segment: "b1", takes: { tb1: "0", tb1x: "0" }, silent: false, origin: 0, start: 0, entryAt: 0, exitAt: S(8), stopAt: S(8), endAt: S(8), points: [[0, 1, true]], sync: null, planned: false, held: false, committed: true, offset: 0 };
  await host.render({
    voices: [v],
    syncChanges: [{ at: S(2), sync: { groups: {}, parameters: { AIR: 0 } } }],
    initialSync: { groups: {}, parameters: { AIR: 1 } },
    Context: FakeOfflineContext,
    Renderer: Recorder,
  });
  const ctx = made[0].ctx,
    [rendered] = made[0].voices;
  assert.equal(ctx.oscillators.length, 1, "the LFO, in the offline context");
  assert.equal(ctx.delays.length, 1, "the inheriting track's comb only");
  const wet = rendered.filters.filter((f) => f.effect)[1].param;
  assert.equal(wet.events.find(([, , t]) => t === 0)[1], 0.5, "half wet from the start");
  near(wet.events.at(-1)[1], 0.9, "the change two seconds in reaches it");
  assert.equal(wet.events.at(-1)[2], 2);
});
