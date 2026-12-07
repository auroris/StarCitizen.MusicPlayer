import test from "node:test";
import assert from "node:assert/strict";
import { MusicHost } from "../public/music-host.js";
import { MusicEngine, fromSeconds as S, toSeconds } from "../public/music-engine.js";
import { Player } from "../public/engine.js";
import { amplitude } from "../public/wwise.js";
import { world } from "./helpers/music-fixtures.js";
import {
  DecodingPlayer,
  FakeOfflineContext,
  FakePlayer,
  Param,
  ownRecordings,
} from "./helpers/music-host-fakes.js";

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, msg + ": " + a + " vs " + b);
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

test("decoding ahead: one recording at a time, in order, and a later voice uses it", async () => {
  const w = ownRecordings();
  const player = new DecodingPlayer(w.media);
  const { host } = await setup({ player, w, warmBytes: 100 * MB });
  assert.equal(player.pinned, host.warm.pinned);
  host.prewarm([{ segment: "b1" }, { segment: "c1" }, { segment: "d1" }]);
  host.prewarm([{ segment: "b1" }, { segment: "c1" }, { segment: "d1" }]);
  assert.deepEqual(player.requests, ["b1.wav"], "one at a time");
  await player.finish("b1.wav");
  assert.deepEqual(player.requests, ["b1.wav", "c1.wav"]);
  await player.finish("c1.wav");
  await player.finish("d1.wav");
  assert.deepEqual(player.requests, ["b1.wav", "c1.wav", "d1.wav"]);
  assert.equal(host.warm.pinned.size, 3);
  const v = rec({ segment: "b1", takes: {} });
  host.sync([v], 0);
  await tick();
  host.sync([v], 0);
  assert.equal(player.voices.length, 1);
  assert.equal(player.requests.filter((r) => r === "b1.wav").length, 1, "decoded once");
  host.prewarm([{ segment: "d1" }]);
  assert.deepEqual([...host.warm.pinned.keys()], ["d1.wav"], "a new list replaces the old");
  host.forget();
  assert.equal(host.warm.pinned.size, 0);
});

test("decoding ahead stays within its memory allowance", async () => {
  const w = ownRecordings();
  const player = new DecodingPlayer(w.media);
  const { host } = await setup({ player, w, warmBytes: 5 * MB });
  host.prewarm([{ segment: "b1" }, { segment: "c1" }]);
  await player.finish("b1.wav");
  host.prewarm([{ segment: "b1" }, { segment: "c1" }]);
  assert.deepEqual(player.requests, ["b1.wav"], "only one 3.84 MB recording fits");
});

test("audio a voice needs is loaded before anything is decoded ahead", async () => {
  const w = ownRecordings();
  const player = new DecodingPlayer(w.media);
  const { host } = await setup({ player, w, warmBytes: 100 * MB });
  host.want([rec({ segment: "a2", takes: {} })]);
  assert.deepEqual(player.requests, ["a2.wav"]);
  host.prewarm([{ segment: "b1" }]);
  assert.deepEqual(player.requests, ["a2.wav"], "a2 is still loading");
  await player.finish("a2.wav");
  await tick();
  assert.deepEqual(player.requests, ["a2.wav", "b1.wav"]);
});

test("nothing is decoded ahead unless an allowance is given", async () => {
  const w = ownRecordings();
  const player = new DecodingPlayer(w.media);
  const { host } = await setup({ player, w });
  host.prewarm([{ segment: "b1" }]);
  host.sync([], 0);
  assert.equal(player.requests.length, 0);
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
  player.buffers = buffers();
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
const buffers = () => new Map([["m.ogg", { sampleRate: 48000, duration: 100, path: "m.ogg" }]]);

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
  player.buffers = buffers();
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

test("render cuts a voice that stops before its end", async () => {
  const { host, player } = await setup();
  player.buffers = buffers();
  const { made, Recorder } = renderer();
  await host.render({ voices: [rec({ stopAt: S(3) }), rec({ id: "b", start: S(2), origin: S(2), stopAt: S(8) })], Context: FakeOfflineContext, Renderer: Recorder });
  const [cut] = [...made[0].voices];
  assert.deepEqual(cut.master.gain.events, [["set", 1, 0], ["ramp", 1, 3], ["set", 0, 3]]);
});

test("a hard cut sounds at full gain up to the cut, live and rendered", async () => {
  const { host, player, sync } = await setup();
  player.buffers = buffers();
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

test("render reuses decoded audio, skipping buffers with a different sample rate", async () => {
  const { host, player } = await setup();
  let decoded = 0;
  player.buffers = new Map([["m.ogg", { sampleRate: 44100, duration: 10 }]]);
  class FakeRenderer {
    async buffer(path) {
      decoded++;
      return { sampleRate: 48000, duration: 10, path };
    }
    async prepare(segment) {
      await this.buffer("m.ogg");
      return { segment };
    }
    schedule() {
      return { master: { gain: new Param() } };
    }
  }
  await host.render({ voices: [rec()], Renderer: FakeRenderer, Context: FakeOfflineContext, rate: 48000 });
  assert.equal(decoded, 1);
  player.buffers = new Map([["m.ogg", { sampleRate: 48000, duration: 10 }]]);
  await host.render({ voices: [rec()], Renderer: FakeRenderer, Context: FakeOfflineContext, rate: 48000 });
  assert.equal(decoded, 1, "a matching buffer is reused");
  player.buffers = new Map();
  host.warm.pinned.set("m.ogg", { sampleRate: 48000, duration: 10 });
  await host.render({ voices: [rec()], Renderer: FakeRenderer, Context: FakeOfflineContext, rate: 48000 });
  assert.equal(decoded, 1, "so is one decoded ahead");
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
