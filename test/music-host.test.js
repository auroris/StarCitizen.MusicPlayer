import test from "node:test";
import assert from "node:assert/strict";
import { MusicHost } from "../public/music-host.js";
import { MusicEngine, fromSeconds as S, toSeconds } from "../public/music-engine.js";
import { Player } from "../public/engine.js";
import { amplitude, cutoffHz } from "../public/wwise.js";
import { world } from "./helpers/music-fixtures.js";
import {
  FakeOfflineContext,
  FakePlayer,
  Param,
  fakeAudio,
} from "./helpers/music-host-fakes.js";

const near = (a, b, msg, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, msg + ": " + a + " vs " + b);
const tick = () => new Promise((resolve) => setImmediate(resolve));
const MB = 1024 * 1024;

// A voice record as MusicEngine.voices() gives it, times in samples.
function rec(o = {}) {
  const v = {
    id: "v1",
    lane: "l1",
    root: "MUSIC",
    kind: "segment",
    role: "start",
    segment: "a1",
    takes: { ta1: "0" },
    silent: false,
    origin: 0,
    start: 0,
    entryAt: S(1),
    exitAt: S(9),
    stopAt: S(9.9),
    endAt: S(9.9),
    points: null,
    sync: null,
    planned: false,
    held: false,
    committed: true,
    ...o,
  };
  v.offset = v.start - v.origin;
  v.points ??= [[v.start, 1, true]];
  return v;
}

async function setup({ tweak, player, w = world(), base = 0, ...options } = {}) {
  tweak?.(w);
  player ??= new FakePlayer();
  const notes = [],
    errors = [];
  const host = new MusicHost({
    player,
    ...w,
    onNote: (t) => notes.push(t),
    onError: (e) => errors.push(e),
    ...options,
  });
  await host.activate();
  host.setBase(base);
  // Audio clock and simulation time move together: sim = (audio - base) * RATE.
  const at = (seconds) => {
    player.ctx.currentTime = seconds;
    return S(seconds - base);
  };
  const sync = (voices, seconds) => host.sync(voices, at(seconds));
  return { host, player, w, notes, errors, at, sync };
}

test("a voice is created about a second before its start, at its audio time and offset, once", async () => {
  const { host, player, sync } = await setup({ base: 10 });
  const v = rec({ origin: S(4), start: S(5) });
  sync([v], 13.9);
  assert.equal(player.voices.length, 0, "not yet due");
  sync([v], 14.05);
  assert.equal(player.voices.length, 1);
  near(player.voices[0].start, 15, "start on the audio clock");
  near(player.voices[0].offset, 1, "offset into the segment");
  assert.deepEqual(player.voices[0].master.gain.events, [["set", 1, 15]]);
  sync([v], 14.5);
  sync([v], 15.5);
  assert.equal(player.voices.length, 1, "created once");
  assert.ok(host.layers("v1"));
  assert.equal(host.layers("nope"), null);
});

test("a voice whose start passed starts part-way, its envelope evaluated there", async () => {
  const { player, sync } = await setup({ base: 10 });
  const v = rec({ origin: S(4), start: S(5), points: [[S(5), 0, true], [S(7), 1, false]] });
  sync([v], 16);
  const [voice] = player.voices;
  near(voice.start, 16.05, "as soon as possible");
  near(voice.offset, 2.05, "part-way in");
  const [[kind, value, t], ramp] = voice.master.gain.events;
  assert.equal(kind, "set");
  near(t, 16.05, "envelope starts at the late start");
  near(value, 0.525, "fade-in value at that moment");
  assert.deepEqual(ramp, ["ramp", 1, 17]);
});

test("held, planned, uncommitted and silent voices are not created", async () => {
  const { player, sync } = await setup();
  const voices = [
    rec({ id: "h", held: true, committed: false }),
    rec({ id: "p", planned: true }),
    rec({ id: "u", committed: false }),
    rec({ id: "s", segment: "cl", silent: true, takes: null }),
  ];
  sync(voices, 0);
  sync(voices, 0.5);
  assert.equal(player.voices.length, 0);
  assert.deepEqual(player.prepared.map(([id]) => id), ["a1"], "audio still loads ahead, silence does not");
  voices[2] = rec({ id: "u" });
  sync(voices, 0.6);
  assert.equal(player.voices.length, 1, "created once committed");
});

// b1's one track plays sub-track 0 or 1 by switch S.
const switching = (w) => {
  w.nodes.tb1 = { SwitchParams: { uGroupID: "S", uDefaultSwitch: "s0", arSwitchAssoc: ["s0", "s1"] } };
  const track = w.segments.get("b1").tracks[0];
  track.clips.push({ ...track.clips[0], trackID: "1" });
};
const swapTo = (take, at, lead = 1) => ({
  track: "tb1", take, at: S(at), heard: S(at - lead),
  in: [[S(at - lead), 0, true], [S(at), 1, false]],
  out: [[S(at), 1, true], [S(at), 0, true]],
});

test("a switch track plays as a voice of its own, and its sub-track changes while the piece goes on", async () => {
  const { host, player, sync } = await setup({ tweak: switching });
  const v = rec({ segment: "b1", takes: { tb1: "0" }, stopAt: S(8), endAt: S(8), exitAt: S(8) });
  sync([v], 0);
  assert.deepEqual(player.voices.map((x) => [x.tracks, x.takes, x.start]), [
    [{ except: ["tb1"] }, { tb1: "0" }, 0],
    [{ only: ["tb1"] }, { tb1: "0" }, 0],
  ]);
  assert.deepEqual(player.voices[1].volume.gain.events, [], "its sub-track at full level");
  // The switch moves: sub-track 1 fades in over the second before 3 s, where 0 is cut.
  const swapped = { ...v, swaps: [swapTo("1", 3)] };
  sync([swapped], 1.6);
  assert.equal(player.voices.length, 3);
  const [, old, fresh] = player.voices;
  assert.deepEqual([fresh.tracks, fresh.takes], [{ only: ["tb1"] }, { tb1: "1" }]);
  near(fresh.start, 2, "where its fade-in starts");
  near(fresh.offset, 2, "at the piece's position");
  assert.deepEqual(fresh.volume.gain.events, [["set", 0, 2], ["ramp", 1, 3]]);
  assert.deepEqual(old.volume.gain.events, [["set", 0, 3]], "cut where the new one is in");
  assert.deepEqual(fresh.master.gain.events, [["set", 1, 2]], "under the piece's own envelope");
  // The piece fades out: every part of it does.
  const fading = { ...swapped, points: [[0, 1, true], [S(4), 1, true], [S(5), 0, false]], stopAt: S(5) };
  sync([fading], 3.5);
  for (const voice of player.voices) assert.deepEqual(voice.master.gain.events.slice(-3), [["set", 1, 4], ["ramp", 0, 5], ["set", 0, 5]]);
  // A swap taken back before it is heard takes its part with it.
  const more = { ...fading, swaps: [...fading.swaps, swapTo("0", 4.8, 0.5)] };
  sync([more], 3.7);
  assert.equal(player.voices.length, 4);
  sync([fading], 3.8);
  assert.deepEqual(player.ended, [player.voices[3]]);
  assert.deepEqual(fresh.volume.gain.events.slice(-1), [["set", 1, 3.8]], "and the one before plays on");
  assert.deepEqual(host.layers("v1"), { total: 0, audible: 0 });
  sync([], 3.9);
  assert.equal(player.ended.length, 4, "all of it ends with the voice");
});

test("a switch track on a sub-track without audio plays nothing for it", async () => {
  const { player, sync } = await setup({ tweak: switching });
  sync([rec({ segment: "b1", takes: { tb1: "-1" }, stopAt: S(8), endAt: S(8) })], 0);
  await tick();
  sync([rec({ segment: "b1", takes: { tb1: "-1" }, stopAt: S(8), endAt: S(8) })], 0.1);
  assert.deepEqual(player.voices.map((x) => x.tracks), [{ except: ["tb1"] }]);
});

test("envelope and stop changes reach a sounding voice; removed and finished voices are ended", async () => {
  const { player, sync } = await setup({ base: 2 });
  const a = rec({ id: "a" }),
    b = rec({ id: "b", segment: "b1", takes: {}, stopAt: S(8), endAt: S(8) });
  sync([a, b], 1.5);
  assert.equal(player.voices.length, 2);
  const [va, vb] = player.voices;
  // A transition fades `a` out from 5 s to 6 s, where it stops.
  const cut = { ...a, points: [[0, 1, true], [S(5), 1, true], [S(6), 0, false]], stopAt: S(6) };
  sync([cut, b], 4);
  assert.deepEqual(va.master.gain.events.slice(1), [
    ["set", 1, 4],
    ["set", 1, 7],
    ["ramp", 0, 8],
    ["set", 0, 8],
  ]);
  sync([cut, b], 5);
  assert.deepEqual(player.ended, []);
  sync([cut], 5.1);
  assert.deepEqual(player.ended, [vb], "dropped from the list before its stop");
  sync([cut], 8.05);
  assert.equal(player.ended.length, 1, "kept until a moment after its stop");
  sync([cut], 8.2);
  assert.deepEqual(player.ended, [vb, va], "past its stop");
  sync([cut], 9);
  assert.equal(player.voices.length, 2, "never created again");
});

test("a voice that drops out of the list after its stop is ended when the audio gets there", async () => {
  const { host, player } = await setup();
  const v = rec({ stopAt: S(2), endAt: S(2) });
  player.ctx.currentTime = 0;
  host.sync([v], 0);
  player.ctx.currentTime = 1.9;
  host.sync([], S(2.05));
  assert.equal(player.ended.length, 0, "the simulation ran past its stop; the audio has not");
  player.ctx.currentTime = 2.2;
  host.sync([], S(2.2));
  assert.equal(player.ended.length, 1);
});

test("ids are used as given, a missing held flag means not held", async () => {
  const { host, player, sync } = await setup();
  const { held, ...seven } = rec({ id: 7 });
  const prefixed = rec({ id: "s2:7", segment: "b1", takes: {} });
  assert.equal(held, false);
  sync([seven, prefixed], 0);
  assert.deepEqual(player.voices.map((v) => v.id), ["a1", "b1"]);
  assert.ok(host.layers(7));
  assert.equal(host.layers("7"), null);
  sync([prefixed], 0.1);
  assert.deepEqual(player.ended.map((v) => v.id), ["a1"]);
});

test("takes changing before the start load the new audio", async () => {
  const { host, player, w, sync } = await setup({ base: 0 });
  const v = rec({ segment: "r1", takes: { tr1: "0" }, start: S(3), committed: false });
  host.want([v]);
  host.want([v]);
  assert.equal(player.prepared.length, 1, "idempotent");
  sync([v], 0);
  const changed = { ...v, takes: { tr1: "1" } };
  sync([changed], 1);
  assert.deepEqual(player.prepared, [["r1", { tr1: "0" }], ["r1", { tr1: "1" }]]);
  assert.equal(host.ready(changed), true);
  sync([{ ...changed, committed: true }], 2.1);
  assert.deepEqual(player.voices[0].takes, { tr1: "1" });
  assert.ok(w.segments.get("r1"));
});

test("a failed load plays silently, notes once, and later ticks keep working", async () => {
  const { host, player, notes, errors, sync } = await setup({
    tweak: (w) => (w.segments.get("a2").broken = true),
  });
  const bad = rec({ id: "bad", segment: "a2", takes: {} });
  const good = rec({ id: "good", start: S(2) });
  sync([bad, good], 0);
  sync([bad, good], 0.5);
  assert.deepEqual(notes, ["Could not load the audio for Part 2 of 2; it plays silently"]);
  assert.equal(errors.length, 1);
  assert.equal(host.ready(bad), true, "a failed load is ready: it plays silently");
  sync([bad, good], 1.1);
  assert.deepEqual(player.voices.map((v) => v.id), ["a1"]);
  assert.equal(notes.length, 1);
  host.halt();
  assert.equal(host.ready(bad), false);
  host.segments.get("a2").broken = false;
  sync([bad], 0);
  assert.equal(player.voices.at(-1).id, "a2");
});

test("a voice that cannot be scheduled is noted once and the others still play", async () => {
  const { player, notes, errors, sync } = await setup({
    tweak: (w) => (w.segments.get("b1").unplayable = true),
  });
  const bad = rec({ id: "bad", segment: "b1", takes: {} }),
    good = rec({ id: "good" });
  sync([bad, good], 0);
  sync([bad, good], 0.2);
  assert.deepEqual(notes, ["Could not play Part 1: no nodes"]);
  assert.equal(errors.length, 1);
  assert.deepEqual(player.voices.map((v) => v.id), ["a1"]);
});

test("ready() reflects loading, silence and failure", async () => {
  const player = new FakePlayer();
  player.held.set("a1", null);
  player.held.set("a2", null);
  const { host } = await setup({ player });
  const loading = rec(),
    failing = rec({ id: "v2", segment: "a2", takes: {} }),
    silent = rec({ id: "s", segment: "cl", silent: true, takes: null });
  assert.equal(host.ready(loading), false, "not asked for");
  assert.equal(host.ready(silent), true);
  host.want([loading, failing, silent]);
  assert.equal(host.ready(loading), false);
  player.held.get("a1")();
  player.held.get("a2")(true);
  await tick();
  assert.equal(host.ready(loading), true);
  assert.equal(host.ready(failing), true);
  host.sync([loading, failing], 0);
  assert.equal(player.voices.length, 1);
});

// ── Claims: what is decoded, and for whom ─────────────────────────────────
const claimsOf = (player, owner) => player.claims.filter((c) => c[0] === owner);

test("what plays is claimed from where it is to its stop, and only anew when that changes", async () => {
  const { host, player, sync } = await setup();
  const v = rec({ stopAt: S(8), endAt: S(9.9) });
  sync([v], 0);
  assert.deepEqual(claimsOf(player, "playing"), [["playing", [{ segment: "a1", at: 0, until: 8, ahead: true }], 0]]);
  sync([v], 2);
  sync([v], 4.9);
  assert.equal(claimsOf(player, "playing").length, 1, "the same claim is not made twice");
  sync([v], 5.1);
  assert.deepEqual(claimsOf(player, "playing").at(-1)[1], [{ segment: "a1", at: 5, until: 8, ahead: true }], "what lies behind is let go");
  sync([], 9);
  assert.deepEqual(claimsOf(player, "playing").at(-1)[1], [], "nothing plays: nothing is kept");
  assert.equal(host.loads.size, 0);
});

test("the next seconds of what plays go before any guess, the remainder after them", async () => {
  const { host, player, sync } = await setup();
  const long = rec({ stopAt: S(90), endAt: S(90) });
  sync([long], 0);
  assert.deepEqual(claimsOf(player, "playing").at(-1), ["playing", [{ segment: "a1", at: 0, until: 20, ahead: true }], 0]);
  assert.deepEqual(claimsOf(player, "rest").at(-1), ["rest", [{ segment: "a1", at: 20, until: 90, ahead: true }], 4]);
  host.prewarm([{ segment: "b1" }]);
  assert.ok(claimsOf(player, "next").at(-1)[2] < 4, "a guess's opening is decoded before the remainder");
  sync([long], 62);
  assert.deepEqual(claimsOf(player, "playing").at(-1)[1], [{ segment: "a1", at: 60, until: 80, ahead: true }], "the near stretch moves with the music");
  assert.deepEqual(claimsOf(player, "rest").at(-1)[1], [{ segment: "a1", at: 80, until: 90, ahead: true }]);
  sync([long], 71);
  assert.deepEqual(claimsOf(player, "rest").at(-1)[1], [], "all that is left is near");
});

test("voices asked for ahead are claimed after those playing, until asked otherwise", async () => {
  const { host, player, sync } = await setup();
  const a = rec(),
    b = rec({ id: "b", segment: "b1", takes: {}, origin: S(9), start: S(9), stopAt: S(17), endAt: S(17) });
  sync([a], 0);
  host.want([b]);
  assert.deepEqual(claimsOf(player, "playing").at(-1)[1].map((i) => i.segment), ["a1", "b1"]);
  sync([a], 1);
  assert.ok(host.loads.has("b1|{}"), "kept though no listed voice uses it yet");
  host.want([]);
  sync([a], 1.1);
  assert.deepEqual(claimsOf(player, "playing").at(-1)[1].map((i) => i.segment), ["a1"]);
  assert.ok(!host.loads.has("b1|{}"));
});

test("a voice waits for its first audio and then joins part-way in", async () => {
  const { host, player, sync } = await setup();
  player.unprimed.add("a1");
  const v = rec();
  sync([v], 0);
  assert.equal(host.ready(v), false);
  sync([v], 1);
  assert.equal(player.voices.length, 0, "nothing sounds before its audio is there");
  player.unprimed.clear();
  assert.equal(host.ready(v), true);
  sync([v], 2);
  assert.equal(player.voices.length, 1);
  near(player.voices[0].offset, 2.05, "late: it starts where the music is");
});

test("a recording that cannot be read is noted once and its piece plays silently", async () => {
  const { host, player, sync, notes, errors } = await setup();
  player.failure = (prepared) => (prepared.segment.id === "a1" ? Error("Missing audio: m.ogg") : null);
  const v = rec();
  sync([v], 0);
  sync([v], 0.1);
  assert.equal(host.ready(v), true, "not waited for");
  assert.equal(player.voices.length, 0);
  assert.deepEqual(notes, ["Could not load the audio for Part 1 of 2; it plays silently"]);
  assert.equal(errors.length, 1);
  assert.deepEqual(claimsOf(player, "playing").at(-1)[1], []);
});

test("guesses claim the opening of each piece, each owner for itself, and forget lets go of all", async () => {
  const { host, player } = await setup();
  host.prewarm([{ segment: "b1" }, { segment: "c1", offset: S(2) }, { segment: "nowhere" }]);
  host.prewarm([{ segment: "b1" }, { segment: "c1", offset: S(2) }, { segment: "nowhere" }]);
  assert.deepEqual(claimsOf(player, "next"), [
    ["next", [{ segment: "b1", at: 0, until: 10, ahead: true }, { segment: "c1", at: 2, until: 12, ahead: true }], 3],
  ], "once, in order, a piece that does not exist passed over");
  host.prewarm([{ segment: "d1" }], "hover");
  assert.deepEqual(claimsOf(player, "hover"), [["hover", [{ segment: "d1", at: 0, until: 10, ahead: true }], 2]], "pointed at goes before what is only expected");
  host.prewarm([{ segment: "d1" }]);
  assert.deepEqual(claimsOf(player, "next").at(-1)[1].map((i) => i.segment), ["d1"], "a new list replaces the old");
  host.prewarm([], "hover");
  assert.deepEqual(claimsOf(player, "hover").at(-1), ["hover", [], 2]);
  host.forget();
  assert.deepEqual(player.claims.slice(-4), [["playing"], ["hover"], ["next"], ["rest"]]);
  host.prewarm([{ segment: "d1" }]);
  assert.deepEqual(claimsOf(player, "next").at(-1)[1].map((i) => i.segment), ["d1"], "and it is claimed again when asked again");
});

test("a piece without audio is left out of a guess", async () => {
  const { host, player } = await setup({ tweak: (w) => (w.segments.get("b1").broken = true) });
  host.prewarm([{ segment: "b1" }, { segment: "c1" }]);
  assert.deepEqual(claimsOf(player, "next").at(-1)[1].map((i) => i.segment), ["c1"]);
});

test("halt ends everything; transport calls reach the player", async () => {
  const { host, player, sync } = await setup();
  assert.equal(new MusicHost({ player: new FakePlayer() }).now(), 0, "0 before activation");
  const voices = [rec({ id: "a" }), rec({ id: "b", segment: "b1", takes: {} })];
  sync(voices, 0);
  host.halt();
  assert.equal(player.ended.length, 2);
  assert.equal(host.layers("a"), null);
  sync(voices, 0.1);
  assert.equal(player.voices.length, 4, "after a seek the same voices play again");
  await host.suspend();
  await host.resume();
  assert.deepEqual(player.calls, ["activate", "suspend", "resume"]);
  player.ctx.currentTime = 7;
  assert.equal(host.now(), 7);
});

test("game sync reaches the player; immediate sets the mix without fades", async () => {
  const { host, player, sync } = await setup();
  const next = { groups: { G: "B" }, parameters: {} };
  host.gameSync(next);
  assert.deepEqual(player.syncs, [next]);
  player.gameSync = () => {
    throw Error("boom");
  };
  host.gameSync(next);
  sync([rec()], 0);
  const param = new Param();
  const nodes = host.nodes;
  nodes.a1.pStateChunks = {
    AkStateGroupChunk: {
      ulStateGroupID: "G",
      pStates: { AkState: [{ ulStateID: "C", "AkPropBundle<float,unsigned short>": { pProps: { AkPropBundle: { pID: { label: "Volume" }, pValue: "-6" } } } }] },
    },
  };
  const fader = { set: (...args) => param.events.push(args) };
  player.voices[0].faders.set("a1", fader);
  player.ctx.currentTime = 3;
  host.gameSync({ groups: { G: "C" }, parameters: {} }, { immediate: true });
  assert.deepEqual(param.events, [[amplitude(-6), 3]]);
  assert.deepEqual(player.sync, { groups: { G: "C" }, parameters: {} });
});

test("a gliding game parameter reaches the player on the audio clock", async () => {
  const { host, player } = await setup({ base: 0.5 });
  const glide = { from: 0, to: 100, start: S(1), end: S(2), curve: "Linear" };
  host.gameSync({ groups: {}, parameters: { P: 100 }, glides: { P: glide } });
  assert.deepEqual(player.syncs[0].glides.P, { ...glide, start: 1.5, end: 2.5 });
  host.gameSync({ groups: {}, parameters: { P: 100 } });
  assert.equal(player.syncs[1].glides, undefined);
});

test("a stopped lane's fading tail keeps sounding and ends after its fade", async () => {
  const w = world();
  const engine = new MusicEngine({ ...w, seed: 1 });
  const { host, player, sync } = await setup({ w });
  engine.command({ type: "postEvent", event: "START" });
  const run = (to) => {
    for (let t = engine.time + S(0.05); t <= S(to); t += S(0.05)) {
      engine.advance(t);
      sync(engine.voices(), toSeconds(t));
    }
  };
  run(3);
  engine.command({ type: "stopLane", root: "MUSIC", transitionMs: 1000 });
  sync(engine.voices(), toSeconds(engine.time));
  const [a1] = player.voices;
  assert.equal(player.ended.length, 0, "still sounding");
  assert.deepEqual(a1.master.gain.events.slice(-2), [["ramp", 0, 4], ["set", 0, 4]], "fading to silence at 4 s");
  run(4.2);
  assert.deepEqual(player.ended, [a1]);
});

// b1's volume follows game parameter P: silent at 0, full at 100.
const rtpcVolume = (w) => {
  w.nodes.b1.pRTPCMgr = {
    RTPC: {
      RTPCID: "P",
      rtpcType: { label: "GameParameter" },
      ParamID: { label: "Volume" },
      eScaling: { label: "dB" },
      pRTPCMgr: { AkRTPCGraphPoint: [{ From: "0", To: "-1" }, { From: "100", To: "0" }] },
    },
  };
};

test("a gliding parameter moves a volume curve along the glide; a voice starting mid-glide joins it", async () => {
  const { host, player } = await setup({ tweak: rtpcVolume });
  player.audio = fakeAudio();
  const { made, Recorder } = renderer();
  const b = rec({ id: "b", segment: "b1", takes: {}, origin: S(1), start: S(1), stopAt: S(9), endAt: S(9), sync: { groups: {}, parameters: {} } }),
    late = rec({ id: "late", segment: "b1", takes: {}, origin: S(2.5), start: S(2.5), entryAt: S(2.5), sync: { groups: {}, parameters: { P: 100 } }, stopAt: S(9), endAt: S(9) });
  const glide = { from: 0, to: 100, start: S(2), end: S(3), curve: "Linear" };
  const changes = [{ at: S(2), sync: { groups: {}, parameters: { P: 100 }, glides: { P: glide } } }];
  await host.render({ voices: [b, late], syncChanges: changes, initialSync: {}, Context: FakeOfflineContext, Renderer: Recorder });
  const [rb, rl] = [...made[0].voices];
  const fader = rb.faders.get("b1");
  near(fader.at(1.5), amplitude(-96.3), "silent before the glide");
  near(fader.at(2.5), 0.5, "half way up the curve half way through");
  near(fader.at(3), 1, "full at its end");
  assert.ok(fader.param.events.some(([kind, , t]) => kind === "ramp" && t === 3));
  const joined = rl.faders.get("b1");
  near(joined.at(2.5), 0.5, "starts where the glide is");
  near(joined.at(3), 1, "and follows it");
});

test("a real engine's schedule is played on time, each voice once", async () => {
  const w = world();
  const engine = new MusicEngine({ ...w, seed: 1 });
  const player = new FakePlayer();
  const host = new MusicHost({ player, ...w });
  await host.activate();
  host.setBase(0.5);
  engine.command({ type: "postEvent", event: "START" });
  const seen = new Map();
  for (let t = S(0.01); t <= S(12); t += S(0.05)) {
    engine.advance(t);
    player.ctx.currentTime = 0.5 + toSeconds(t);
    for (const v of engine.voices()) if (!v.silent && v.committed) seen.set(v.id, v);
    host.want(engine.voices());
    host.sync(engine.voices(), t);
  }
  const audible = [...seen.values()];
  assert.deepEqual(audible.map((v) => v.segment), ["a1", "a2"]);
  assert.deepEqual(player.voices.map((v) => v.id), ["a1", "a2"]);
  audible.forEach((v, i) => {
    near(player.voices[i].start, 0.5 + toSeconds(v.start), v.segment + " start");
    near(player.voices[i].offset, toSeconds(v.offset), v.segment + " offset");
  });
});

// ── Render ────────────────────────────────────────────────────────────────
function renderer() {
  const made = [];
  class Recorder extends Player {
    constructor(...args) {
      super(...args);
      made.push(this);
    }
  }
  return { made, Recorder };
}

test("render places voices at their times with their envelopes, cuts and game sync changes", async () => {
  const { host, player } = await setup({
    tweak: (w) => {
      w.nodes.b1.pStateChunks = {
        AkStateGroupChunk: {
          ulStateGroupID: "H",
          eStateSyncType: { label: "Immediate" },
          pStates: { AkState: [{ ulStateID: "X", "AkPropBundle<float,unsigned short>": { pProps: { AkPropBundle: { pID: { label: "Volume" }, pValue: "-12" } } } }] },
        },
      };
    },
  });
  player.audio = fakeAudio();
  player.settings = { stateGroups: { H: { transitionMs: 0 } } };
  const { made, Recorder } = renderer();
  const a = rec({ id: "a", stopAt: S(5), points: [[0, 1, true], [S(4), 1, true], [S(5), 0, false]] }),
    b = rec({ id: "b", segment: "b1", takes: {}, origin: S(5), start: S(5), stopAt: S(13), endAt: S(13), sync: { groups: {}, parameters: {} } }),
    silent = rec({ id: "s", segment: "cl", silent: true, takes: null });
  const changes = [{ at: S(7), sync: { groups: { H: "X" }, parameters: {} } }];
  const out = await host.render({ voices: [b, a, silent], syncChanges: changes, initialSync: {}, Context: FakeOfflineContext, Renderer: Recorder });
  assert.equal(out.length, 2);
  assert.ok(out[0] instanceof ArrayBuffer);
  const ctx = FakeOfflineContext.made.at(-1);
  assert.equal(ctx.length, 13 * 48000 + 1);
  const [ra, rb] = [...made[0].voices];
  near(ra.start, 0, "a starts at 0");
  near(rb.start, 5, "b starts at 5");
  assert.deepEqual(ra.master.gain.events, [["set", 1, 0], ["set", 1, 4], ["ramp", 0, 5], ["set", 0, 5]]);
  assert.deepEqual(ctx.sources.map((s) => s.when), [0, 5]);
  const fader = rb.faders.get("b1");
  assert.ok(fader, "b1 follows state H");
  assert.ok(fader.param.events.some(([kind, v, t]) => kind === "set" && t === 7 && Math.abs(v - amplitude(-12)) < 1e-9), "the change is heard at 7 s");
  near(fader.at(6.9), 1, "before the change");
  near(fader.at(7), amplitude(-12), "after the change");
  assert.equal(host.busy, null);
});

test("render plays a switch track's sub-tracks in turn", async () => {
  const { host, player } = await setup({ tweak: switching });
  player.audio = fakeAudio();
  const { made, Recorder } = renderer();
  const v = rec({ segment: "b1", takes: { tb1: "0" }, stopAt: S(8), endAt: S(8), swaps: [swapTo("1", 3)] });
  await host.render({ voices: [v], Context: FakeOfflineContext, Renderer: Recorder });
  const voices = [...made[0].voices];
  assert.equal(voices.length, 3);
  const [rest, old, fresh] = voices;
  assert.equal(rest.sources.length + rest.feeds.length, 0, "b1 has no other track");
  near(fresh.start, 2, "the new sub-track from its fade-in");
  near(fresh.offset, 2, "at the piece's position");
  assert.deepEqual(old.volume.gain.events.slice(-1), [["set", 0, 3]], "cut where the new one is in");
  assert.deepEqual(fresh.volume.gain.events.slice(-2), [["set", 0, 2], ["ramp", 1, 3]]);
});

test("a filtering player plays tracks through the game's low-pass and high-pass filters", async () => {
  const prop = (label, pValue) => ({ pID: { label }, pValue: String(pValue) });
  const filtered = (w) => {
    // b1's track: LPF 50 of its own, opened by 30 while P is at 1; the
    // segment adds HPF 20; its clip sweeps the LPF from 20 more to none over 4 s.
    w.nodes.tb1 = {
      pProps: { AkPropBundle: [prop("Volume", -3), prop("LPF", 50)] },
      pRTPCMgr: { RTPC: { RTPCID: "P", rtpcType: { label: "GameParameter" }, ParamID: { label: "LPF" }, pRTPCMgr: { AkRTPCGraphPoint: [{ From: "0", To: "0", Interp: { label: "Linear" } }, { From: "1", To: "-30", Interp: { label: "Constant" } }] } } },
      pItems: { AkClipAutomation: { uClipIndex: "0", eAutoType: { label: "LPF" }, pArrayGraphPoints: { AkRTPCGraphPoint: [{ From: "0", To: "20", Interp: { label: "Linear" } }, { From: "4", To: "0", Interp: { label: "Constant" } }] } } },
    };
    w.nodes.b1.pProps = { AkPropBundle: [prop("HPF", 20)] };
  };
  const v = rec({ segment: "b1", takes: {}, stopAt: S(8), endAt: S(8), sync: { groups: {}, parameters: {} } });
  const render = async (filtering, syncChanges = []) => {
    const { host, player } = await setup({ tweak: filtered });
    player.audio = fakeAudio();
    player.filtering = filtering;
    const { made: rendered, Recorder } = renderer();
    await host.render({ voices: [v, rec({ id: "plain", start: S(1), origin: S(1) })], syncChanges, initialSync: {}, Context: FakeOfflineContext, Renderer: Recorder });
    made.push(...rendered);
    return [...rendered[0].voices];
  };
  const made = [];
  const [off] = await render(false);
  assert.deepEqual(off.filters, [], "only where it is asked for");
  const [on, plain] = await render(true);
  assert.deepEqual(plain.filters, [], "a1 has no filter set");
  const [high, low] = on.filters;
  assert.deepEqual([high.name, low.name], ["HPF", "LPF"]);
  assert.deepEqual(high.param.events, [["set", cutoffHz("HPF", 20), 0]], "HPF 20, where it stays");
  near(high.param.events[0][1], 94.1, "some 94 Hz", 0.1);
  const at = (t) => low.param.events.find((e) => Math.abs(e[2] - t) < 1e-9)?.[1];
  near(at(0), cutoffHz("LPF", 70), "LPF 50 and the clip's 20");
  near(at(0), 222.9, "some 223 Hz", 0.1);
  near(at(2), cutoffHz("LPF", 60), "half-way through its sweep: 60");
  near(at(4), cutoffHz("LPF", 50), "the sweep over: 50");
  assert.ok(low.param.events.at(-1)[2] <= 4 + 1e-9, "and it rests there");
  near(made.at(-1).ctx.filters[0].Q.value, -3.0103, "flat to the cutoff: Web Audio takes this Q in dB", 1e-4);
  // The game parameter moves at 2 s: the cutoff follows from then.
  const [moved] = await render(true, [{ at: S(2), sync: { groups: {}, parameters: { P: 1 } } }]);
  const lpf = moved.filters[1].param.events;
  near(lpf.find((e) => Math.abs(e[2] - 1.9) < 1e-9)[1], cutoffHz("LPF", 60.5), "before it, as it was");
  near(lpf.find((e) => e[0] === "set" && Math.abs(e[2] - 2) < 1e-9)[1], 7000, "60 less the parameter's 30");
  near(lpf.at(-1)[1], cutoffHz("LPF", 20), "and 20 once the sweep is over");
});

test("an immediate game sync reaches every part of a voice, and its filters", async () => {
  const { host, player, sync } = await setup({ tweak: switching });
  sync([rec({ segment: "b1", takes: { tb1: "0" }, stopAt: S(8), endAt: S(8) })], 0);
  const seen = [];
  player.voices.forEach((voice, i) => {
    voice.faders.set("b1", { set: (gain, now) => seen.push(["fader", i, now]) });
    voice.filters = [{ moves: true, name: "LPF" }, { moves: false, name: "HPF" }];
  });
  player.tune = (f, s, from) => seen.push(["tune", f.name, s.groups.H, from]);
  player.ctx.currentTime = 1;
  host.gameSync({ groups: { H: "X" }, parameters: {} }, { immediate: true });
  assert.deepEqual(seen, [["fader", 0, 1], ["tune", "LPF", "X", 1], ["fader", 1, 1], ["tune", "LPF", "X", 1]]);
});

test("the audio of a sub-track a switch track changes to is claimed for decoding", async () => {
  const { player, sync } = await setup({ tweak: switching });
  const v = rec({ segment: "b1", takes: { tb1: "0" }, stopAt: S(8), endAt: S(8) });
  const playing = () => player.claims.findLast(([owner, items]) => owner === "playing" && items)[1];
  sync([v], 0);
  assert.deepEqual(playing(), [{ segment: "b1", at: 0, until: 8, ahead: true }], "the voice's own takes");
  player.unprimed.add("b1");
  sync([{ ...v, swaps: [swapTo("1", 3)] }], 1.6);
  assert.deepEqual(playing().map((i) => i.until), [8, 3, 8], "the piece, the sub-track on its way out, the one coming in");
  assert.equal(player.voices.length, 2, "which waits for its audio");
  player.unprimed.clear();
  sync([{ ...v, swaps: [swapTo("1", 3)] }], 1.7);
  assert.equal(player.voices.length, 3);
});

test("render cuts a voice that stops before its end", async () => {
  const { host, player } = await setup();
  player.audio = fakeAudio();
  const { made, Recorder } = renderer();
  await host.render({ voices: [rec({ stopAt: S(3) }), rec({ id: "b", start: S(2), origin: S(2), stopAt: S(8) })], Context: FakeOfflineContext, Renderer: Recorder });
  const [cut] = [...made[0].voices];
  assert.deepEqual(cut.master.gain.events, [["set", 1, 0], ["ramp", 1, 3], ["set", 0, 3]]);
});

test("a hard cut sounds at full gain up to the cut, live and rendered", async () => {
  const { host, player, sync } = await setup();
  player.audio = fakeAudio();
  const { made, Recorder } = renderer();
  // As the engine stores a cut without a fade (music-engine-envelope.js cut).
  const v = rec({ stopAt: S(3), points: [[0, 1, true], [S(3), 0, true]] });
  const expected = [["set", 1, 0], ["ramp", 1, 3], ["set", 0, 3]];
  await host.render({ voices: [v], Context: FakeOfflineContext, Renderer: Recorder });
  assert.deepEqual([...made[0].voices][0].master.gain.events, expected, "rendered");
  sync([v], 0);
  assert.deepEqual(player.voices[0].master.gain.events, expected, "live");
});

test("render reports the piece whose audio can no longer be prepared", async () => {
  const { host } = await setup({ tweak: (w) => (w.segments.get("a2").broken = true) });
  await assert.rejects(
    host.render({ voices: [rec(), rec({ id: "b", segment: "a2", takes: {} })], Renderer: FakePlayer, Context: class {} }),
    /Could not render Part 2 of 2 \(a2\).*no resolved audio/,
  );
  assert.equal(host.busy, null);
});

test("render decodes on the player's store, whole pieces, and lets go of them afterwards", async () => {
  const { host, player } = await setup();
  player.audio = {};
  const calls = [];
  class FakeRenderer {
    constructor(media, nodes, audio) {
      calls.push(["store", audio === player.audio]);
    }
    prepare(segment) {
      return { segment };
    }
    claim(owner, items, rank) {
      calls.push(["claim", /^render\d+$/.test(owner), items.map((i) => [i.prepared.segment.id, i.ahead]), rank]);
    }
    async complete(prepared) {
      calls.push(["complete", prepared.segment.id]);
    }
    release(owner) {
      calls.push(["release", /^render\d+$/.test(owner)]);
    }
    schedule(prepared) {
      calls.push(["schedule", prepared.segment.id]);
      return { master: { gain: new Param() } };
    }
  }
  await host.render({ voices: [rec(), rec({ id: "again", start: S(10), origin: S(10), stopAt: S(19) })], Renderer: FakeRenderer, Context: FakeOfflineContext, rate: 48000 });
  assert.deepEqual(calls, [
    ["store", true],
    ["claim", true, [["a1", undefined]], 0],
    ["complete", "a1"],
    ["complete", "a1"],
    ["schedule", "a1"],
    ["schedule", "a1"],
    ["release", true],
  ]);
});

test("render reports the piece whose audio cannot be decoded, and lets go of the rest", async () => {
  const { host } = await setup();
  let released = 0;
  class FakeRenderer {
    prepare(segment) {
      return { segment };
    }
    claim() {}
    async complete() {
      throw Error("Missing audio: m.ogg");
    }
    release() {
      released++;
    }
  }
  await assert.rejects(
    host.render({ voices: [rec()], Renderer: FakeRenderer, Context: FakeOfflineContext }),
    /Could not render Part 1 of 2 \(a1\): Missing audio: m\.ogg/,
  );
  assert.equal(released, 1);
  assert.equal(host.busy, null);
});

test("log export trims only shared digital silence at the edges", async () => {
  const { host } = await setup();
  const quiet = 2 ** -30;
  for (const [left, right, expected] of [
    [[0, quiet, 0, 0, 0], [0, 0, 0, -quiet, 0], [[quiet, 0, 0], [0, 0, -quiet]]],
    [[0, 0], [0, 0], [[0], [0]]],
  ]) {
    class Context {
      startRendering() {
        return { getChannelData: (i) => Float32Array.from([left, right][i]) };
      }
    }
    const channels = await host.render({ Context, Renderer: FakePlayer });
    assert.deepEqual(channels.map((b) => Array.from(new Float32Array(b))), expected);
  }
});

test("overlapping renders both finish and busy stays set until the latest does", async () => {
  const { host } = await setup();
  const resolvers = [];
  class DeferredContext {
    startRendering() {
      return new Promise((resolve) => resolvers.push(resolve));
    }
  }
  const fakeBuffer = { getChannelData: () => new Float32Array(2) };
  const first = host.render({ voices: [rec()], Renderer: FakePlayer, Context: DeferredContext });
  const second = host.render({ voices: [rec()], Renderer: FakePlayer, Context: DeferredContext });
  while (resolvers.length < 2) await tick();
  assert.ok(host.busy);
  resolvers[0](fakeBuffer);
  assert.equal((await first).length, 2);
  assert.ok(host.busy, "busy while the second render runs");
  resolvers[1](fakeBuffer);
  assert.equal((await second).length, 2);
  assert.equal(host.busy, null);
});
