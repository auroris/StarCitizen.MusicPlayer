import test from "node:test";
import assert from "node:assert/strict";
import { clipNeed, clipRun, stretchWindow, takeStretches } from "../public/engine-policy.js";
import {
  Player,
  authoredDb,
  clipWindow,
  glidePoints,
  layerGain,
  refreshFaders,
  syncMoves,
  timing,
} from "../public/engine.js";
import { Fader, PROPERTIES, amplitude, parameterDb, propertyValue } from "../public/wwise.js";

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, msg + ": " + a + " vs " + b);
const volume = (db) => ({ pProps: { AkPropBundle: { pID: { label: "Volume" }, pValue: String(db) } } });

// ── Clips ─────────────────────────────────────────────────────────────────
test("timing turns a clip's trims into seconds, cutting what lies before the piece", () => {
  const clip = (playAt, begin, end, src = 10000) => ({ fPlayAt: playAt, fBeginTrimOffset: begin, fEndTrimOffset: end, fSrcDuration: src });
  assert.deepEqual(timing(clip(1000, 500, -1000)), { at: 1.5, envelopeSkip: 0, offset: 0.5, length: 8.5, source: 10 });
  assert.deepEqual(timing(clip(-2000, 500, 0)), { at: 0, envelopeSkip: 1.5, offset: 2, length: 8, source: 10 }, "starts before the piece");
});

test("clipWindow places a clip within the voice's play window", () => {
  const clip = (o) => ({ at: 2, offset: 0, length: 4, source: 10, ...o });
  for (const [c, offset, duration, piece, expected, why] of [
    [clip(), 0, 10, 20, { at: 2, skip: 0, startPos: 0, len: 4, repeats: false }, "clip after the voice's start"],
    [clip(), 3, 10, 20, { at: 0, skip: 1, startPos: 1, len: 3, repeats: false }, "voice starts inside the clip"],
    [clip(), 7, 10, 20, { at: 0, skip: 5, startPos: 5, len: -1, repeats: false }, "clip already over"],
    [clip(), 0, 10, 4, { at: 2, skip: 0, startPos: 0, len: 2, repeats: false }, "piece ends inside the clip"],
    [clip({ offset: 6 }), 0, 9, 20, { at: 2, skip: 0, startPos: 6, len: 3, repeats: false }, "decoded recording shorter than its source"],
    [clip({ offset: -0.0005 }), 0, 10, 20, { at: 2, skip: 0, startPos: 0, len: 4, repeats: false }, "tiny negative trim clamps"],
  ]) {
    const got = clipWindow(c, offset, duration, piece);
    for (const key of Object.keys(expected)) near(+got[key], +expected[key], why + " " + key);
  }
});

test("clipWindow loops a clip stretched past its recording", () => {
  const before = clipWindow({ at: 0, offset: -1, length: 6, source: 4 }, 0, 4, 20);
  assert.equal(before.repeats, true);
  assert.equal(before.span, 4);
  near(before.startPos, 3, "a negative trim starts that far from the end");
  assert.equal(before.len, 6, "the full length, not cut at the recording's end");
  const after = clipWindow({ at: 0, offset: 2, length: 6, source: 4 }, 3, 4, 20);
  assert.equal(after.repeats, true);
  near(after.startPos, 1, "wraps past the end");
  near(after.len, 3, "what is left of the clip");
  assert.equal(clipWindow({ at: 0, offset: 0, length: 6, source: 0 }, 0, 4, 20).repeats, false, "unknown source length never loops");
  near(clipWindow({ at: 0, offset: 0, length: 6, source: 8 }, 0, 4, 20).span, 4, "loops over the shorter of recording and source");
});

// ── Gains ─────────────────────────────────────────────────────────────────
test("authoredDb adds the Volume and MakeUpGain an object stores", () => {
  const nodes = {
    a: { pProps: [{ AkPropBundle: [{ pID: { label: "Volume" }, pValue: "-3" }, { pID: { label: "MakeUpGain" }, pValue: "1.5" }, { pID: { label: "Pitch" }, pValue: "7" }] }] },
    b: { pProps: { AkPropBundle: { pID: { label: "Volume" }, pValue: "nope" } } },
  };
  assert.equal(authoredDb("a", nodes), -1.5);
  assert.equal(authoredDb("b", nodes), 0);
  assert.equal(authoredDb("missing", nodes), 0);
});

test("authoredDb is the volume property's own part only: states and curves are the game's", () => {
  const nodes = {
    a: {
      pProps: { AkPropBundle: { pID: { label: "Volume" }, pValue: "-4" } },
      pStateChunks: { AkStateGroupChunk: { ulStateGroupID: "G", pStates: { AkState: { ulStateID: "748895195", "AkPropBundle<float,unsigned short>": { pProps: { AkPropBundle: { pID: { label: "Volume" }, pValue: "-9" } } } } } } },
      pRTPCMgr: { RTPC: { RTPCID: "P", rtpcType: { label: "GameParameter" }, ParamID: { label: "Volume" }, pRTPCMgr: { AkRTPCGraphPoint: { From: "0", To: "-2" } } } },
    },
  };
  assert.equal(authoredDb("a", nodes), -4);
  assert.equal(authoredDb("a", nodes), propertyValue("a", nodes, PROPERTIES.volume, { parts: ["own"] }));
  assert.equal(propertyValue("a", nodes, PROPERTIES.volume), -4 - 9 - 2, "the game adds the rest");
});

test("layerGain mutes, solos and adds inherited volume only on automatic layers", () => {
  const nodes = { t1: volume(-6), t2: volume(0) };
  const voice = { inherited: -6 };
  near(layerGain(voice, "t1", {}, nodes), amplitude(-12), "inherited plus authored");
  near(layerGain(voice, "t1", { levels: { t2: -3 } }, nodes), amplitude(-12), "another override leaves inherited gain intact");
  near(layerGain(voice, "t1", { levels: { t1: 0 } }, nodes), 1, "a 0 dB override replaces both authored and inherited gain");
  assert.equal(layerGain(voice, "t1", { mutes: ["t1"] }, nodes), 0);
  assert.equal(layerGain(voice, "t1", { solos: ["t2"] }, nodes), 0);
  near(layerGain(voice, "t2", { solos: ["t2"] }, nodes), amplitude(-6), "the soloed layer plays");
  near(layerGain(voice, "t2", undefined, nodes), amplitude(-6), "no mix");
});

test("layerGain adds the track's own Randomizer draw for the voice; a manual level replaces it", () => {
  const nodes = { t1: volume(-6) };
  const voice = { inherited: -6, offsets: { t1: { volume: -3, LPF: 20 } } };
  near(layerGain(voice, "t1", {}, nodes), amplitude(-15), "inherited, authored and drawn");
  near(layerGain(voice, "t1", { levels: { t1: -1 } }, nodes), amplitude(-1));
  near(layerGain({ inherited: 0 }, "t1", {}, nodes), amplitude(-6), "no draws: authored only (the mixer's preview)");
});

// P drives b's volume: -96 dB at 0, full at 100.
const rtpc = { pRTPCMgr: { RTPC: { RTPCID: "P", rtpcType: { label: "GameParameter" }, ParamID: { label: "Volume" }, eScaling: { label: "dB" }, pRTPCMgr: { AkRTPCGraphPoint: [{ From: "0", To: "-1" }, { From: "100", To: "0" }] } } } };
const states = (sync = "Immediate") => ({
  pStateChunks: {
    AkStateGroupChunk: {
      ulStateGroupID: "G",
      eStateSyncType: { label: sync },
      pStates: { AkState: [{ ulStateID: "C", "AkPropBundle<float,unsigned short>": volume(-6) }] },
    },
  },
});
const world = () => ({
  seg: { AkMeterInfo: { fTempo: "120", uTimeSigBeatValue: "4", uTimeSigNumBeatsBar: "4" } }, // 2 s bars
  p: { ...rtpc },
  s: { ...states("NextBar") },
  m: { ...states(), ...rtpc },
});
const glide = { from: 0, to: 100, start: 1, end: 3, curve: "Linear" };

test("glidePoints follows a gliding parameter through an object's curve, or gives null", () => {
  const nodes = world();
  const sync = { groups: {}, parameters: { P: 100 }, glides: { P: glide } };
  const path = glidePoints("p", nodes, {}, sync, 2, 4);
  assert.deepEqual(path.map(([t]) => t), [2, 2.25, 2.5, 2.75, 3]);
  near(path[0][1], amplitude(parameterDb("p", nodes, { parameters: { P: 50 } }, {})), "half way");
  near(path[4][1], 1, "full at the end");
  assert.equal(glidePoints("p", nodes, {}, sync, 3), null, "the glide is over");
  assert.equal(glidePoints("s", nodes, {}, sync, 2), null, "an object the parameter does not move");
  assert.equal(glidePoints("p", nodes, {}, { groups: {}, parameters: {} }, 2), null, "nothing gliding");
});

// ── Game sync moves ───────────────────────────────────────────────────────
const moves = (o) => syncMoves({ voiceId: "seg", nodes: world(), settings: {}, now: 5, origin: 0, ...o });

test("syncMoves: a state change waits for its sync point and takes its transition time", () => {
  const settings = { stateGroups: { G: { transitionMs: 500 } } };
  const out = moves({ id: "s", settings, before: { groups: {}, parameters: {} }, next: { groups: { G: "C" }, parameters: {} }, now: 5 });
  assert.deepEqual(out, [{ fader: "volume", gain: amplitude(-6), start: 6, seconds: 0.5 }], "the next bar after 5 s is at 6 s");
  assert.deepEqual(moves({ id: "s", before: { groups: { G: "C" }, parameters: {} }, next: { groups: { G: "C" }, parameters: {} } }), [], "no change, no move");
});

test("syncMoves: a parameter change moves the volume over 50 ms at once", () => {
  const out = moves({ id: "p", before: { groups: {}, parameters: { P: 0 } }, next: { groups: {}, parameters: { P: 100 } } });
  assert.deepEqual(out, [{ fader: "volume", gain: 1, start: 5, seconds: 0.05 }]);
});

test("syncMoves: an object with states moves its state fader and its parameter fader apart", () => {
  const before = { groups: {}, parameters: { P: 0 } };
  const out = moves({ id: "m", state: true, before, next: { groups: { G: "C" }, parameters: { P: 100 } } });
  assert.deepEqual(out, [
    { fader: "state", gain: amplitude(-6), start: 5, seconds: 0 },
    { fader: "volume", gain: 1, start: 5, seconds: 0.05 },
  ]);
  assert.deepEqual(moves({ id: "m", state: true, before, next: { groups: { G: "C" }, parameters: { P: 0 } } }), [
    { fader: "state", gain: amplitude(-6), start: 5, seconds: 0 },
  ], "the parameter fader stays when its parameter does");
});

test("syncMoves: a glide is followed; leaving one sets the volume", () => {
  const flat = { groups: {}, parameters: { P: 100 } };
  const gliding = { ...flat, glides: { P: glide } };
  const [follow, ...rest] = moves({ id: "p", before: { groups: {}, parameters: { P: 0 } }, next: gliding, now: 2 });
  assert.equal(follow.fader, "volume");
  assert.equal(follow.path.length, 17);
  assert.deepEqual(rest, []);
  assert.deepEqual(moves({ id: "p", before: gliding, next: flat, now: 2 }), [{ fader: "volume", gain: 1, start: 2, seconds: 0.05 }], "stopped mid-glide: straight to the value");
  const seen = [];
  moves({ id: "p", before: flat, next: gliding, now: 2, glidePath: (...args) => (seen.push(args), null) });
  assert.deepEqual(seen.map(([id, , t]) => [id, t]), [["p", 2], ["p", 2]], "the caller's glide path is asked");
});

// ── Faders ────────────────────────────────────────────────────────────────
test("refreshFaders jumps faders to the sync in force, follows glides, including during manual overrides", () => {
  const nodes = world();
  const param = () => ({ value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} });
  const voice = () => ({
    faders: new Map([["p", new Fader(param(), 1)], ["m", new Fader(param(), 1)]]),
    stateFaders: new Map([["m", new Fader(param(), 1)]]),
  });
  const sync = { groups: { G: "C" }, parameters: { P: 0 } };
  const v = voice();
  refreshFaders(v, { nodes, sync, settings: {}, now: 1 });
  const silent = amplitude(parameterDb("p", nodes, sync, {}));
  near(v.faders.get("p").at(1), silent, "parameter volume");
  near(v.stateFaders.get("m").at(1), amplitude(-6), "state fader on its state");
  near(v.faders.get("m").at(1), silent, "the parameter fader of a state object leaves the state out");
  const g = voice(),
    path = [[1, 0.25], [2, 1]];
  refreshFaders(g, { nodes, sync, settings: {}, now: 1, glidePath: (id) => (id === "p" ? path : null) });
  assert.equal(g.faders.get("p").path, path, "a glide is followed");
  refreshFaders({}, { nodes, sync, now: 0 });
});

// ── A clip's recording, piece by piece ────────────────────────────────────
test("clipRun walks a clip through its recording, going round where it repeats", () => {
  const straight = clipWindow({ at: 0, offset: 1, length: 4, source: 10 }, 0, 10, 20);
  assert.deepEqual(clipRun(straight, 100, 0), { from: 100, frames: 400 });
  assert.deepEqual(clipRun(straight, 100, 150), { from: 250, frames: 250 });
  assert.equal(clipRun(straight, 100, 400), null, "played out");
  // Two seconds of recording under five seconds of clip, entered half a second in.
  const round = clipWindow({ at: 0, offset: 0.5, length: 5, source: 2 }, 0, 2, 20);
  assert.equal(round.repeats, true);
  assert.deepEqual(clipRun(round, 100, 0), { from: 50, frames: 150 }, "to where it goes round");
  assert.deepEqual(clipRun(round, 100, 150), { from: 0, frames: 200 });
  assert.deepEqual(clipRun(round, 100, 350), { from: 0, frames: 150 }, "the clip ends before the recording does");
  assert.equal(clipRun(round, 100, 500), null);
  assert.equal(clipRun(clipWindow({ at: 30, offset: 0, length: 4, source: 10 }, 0, 10, 20), 100, 0), null, "a clip past the piece plays nothing");
});

test("clipNeed says what of its recording a clip takes, and what of it sounds first", () => {
  const c = { at: 2, offset: 1, length: 8, source: 20 };
  assert.deepEqual(clipNeed(c, 20, 30), { from: 1, to: 9, first: 1 }, "all of the clip, from its start");
  assert.deepEqual(clipNeed(c, 20, 30, 5), { from: 1, to: 9, first: 4 }, "all of it, what sounds five seconds in first");
  assert.deepEqual(clipNeed(c, 20, 30, 5, 30, true), { from: 4, to: 9, first: 4 }, "only what is still to come");
  assert.deepEqual(clipNeed(c, 20, 30, 0, 5, true), { from: 1, to: 4, first: 1 }, "only the opening: the clip comes in two seconds on");
  assert.equal(clipNeed(c, 20, 30, 0, 1.5, true), null, "it does not sound in the first second and a half");
  assert.equal(clipNeed(c, 20, 30, 12, 30, true), null, "it is over by then");
  assert.deepEqual(clipNeed({ at: 0, offset: 0, length: 5, source: 2 }, 2, 30, 3), { from: 0, to: 2, first: 1 }, "a clip that goes round takes all it goes round");
  assert.deepEqual(clipNeed(c, Infinity, 30), { from: 1, to: 9, first: 1 }, "before the recording's length is known");
});

test("releasing one layer restores its inherited game gain while another remains overridden", () => {
  const player = new Player({}, { segment: { ...rtpc, ...volume(-4) }, lead: volume(-2), backing: volume(-3) });
  const clip = { audio: "note.wav", trackID: "take", fPlayAt: 0, fBeginTrimOffset: 0, fEndTrimOffset: 0, fSrcDuration: 1000 };
  const segment = { id: "segment", tracks: ["lead", "backing"].map(id => ({ id, clips: [clip] })) };
  const mix = { levels: { lead: 0, backing: -8 } };
  const db = track => player.layerDb(segment, track, "take", 0, mix);
  player.gameSync({ groups: {}, parameters: { P: 100 } });
  near(db(segment.tracks[0]), 0);
  near(db(segment.tracks[1]), -8);
  delete mix.levels.lead;
  near(db(segment.tracks[0]), -6);
  player.gameSync({ groups: {}, parameters: { P: 0 } });
  assert.ok(db(segment.tracks[0]) < -90);
  near(db(segment.tracks[1]), -8);
  player.gameSync({ groups: {}, parameters: { P: 100 } });
  delete mix.levels.backing;
  near(db(segment.tracks[1]), -7);
});

test("takeStretches plays a switch track's sub-tracks in turn, each with its fades", () => {
  const swap = (take, at, lead) => ({ take, in: [[at - lead, 0, true], [at, 1, false]], out: [[at, 1, true], [at, 0, true]] });
  assert.deepEqual(takeStretches("1", [], 10), [{ take: "1", from: 10, until: Infinity, gain: [] }], "no swap: one sub-track at full level");
  // 1 → 0 at 4 (fading in from 3, the old one cut), 0 → 1 at 7.
  const swaps = [swap("0", 4, 1), swap("1", 7, 0.5)];
  const stretches = takeStretches("1", swaps, 1);
  assert.deepEqual(stretches.map((s) => [s.take, s.from, s.until]), [["1", 1, 4], ["0", 3, 7], ["1", 6.5, Infinity]]);
  assert.deepEqual(stretches[0].gain, [[4, 1, true], [4, 0, true]], "the first is only cut");
  assert.deepEqual(stretches[1].gain, [[3, 0, true], [4, 1, false], [7, 1, true], [7, 0, true]], "faded in, then cut");
  assert.deepEqual(stretches[2].gain, [[6.5, 0, true], [7, 1, false]]);
  // A voice joined part-way (from 5 on) leaves out what was over by then; one ending at 6 what comes after.
  assert.deepEqual(takeStretches("1", swaps, 5).map((s) => [s.take, s.from]), [["0", 5], ["1", 6.5]]);
  assert.deepEqual(takeStretches("1", swaps, 1, 6).map((s) => s.take), ["1", "0"]);
});

test("stretchWindow plays a clip only between a stretch's start and end", () => {
  const c = { at: 1, offset: 0, length: 10, source: 10 };
  assert.deepEqual(stretchWindow(c, 2, 10, 20), { ...clipWindow(c, 2, 10, 20), len: clipWindow(c, 2, 10, 20).len }, "a whole voice: as clipWindow");
  const w = stretchWindow(c, 2, 10, 20, 3, 5);
  assert.deepEqual([w.at, w.skip, w.startPos, w.len], [3, 4, 4, 2], "from 3 s after the voice starts, 4 s into the clip, for 2 s");
  assert.ok(!(stretchWindow(c, 2, 10, 20, 3, 2).len > 0), "a stretch already over plays nothing");
});
