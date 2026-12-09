// Randomizers: an object's min/max offsets on volume, LPF and HPF, drawn per
// play for the object and its ascendants and added to what the game makes
// the property (wwise.js randomOffsets, Player.schedule, MusicHost.random).
import test from "node:test";
import assert from "node:assert/strict";
import { MusicHost } from "../../../src/music-logic/host/host.ts";
import { fromSeconds as S } from "../../../src/music-logic/engine/engine.ts";
import { Player } from "../../../src/audio/engine.ts";
import { amplitude, cutoffHz } from "../../../src/audio/wwise.ts";
import { world } from "../../helpers/music-fixtures.js";
import { FakeOfflineContext, fakeAudio } from "../../helpers/music-host-fakes.js";

const near = (a, b, msg, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, msg + ": " + a + " vs " + b);
const tick = () => new Promise((resolve) => setImmediate(resolve));
const settle = async () => {
  for (let i = 0; i < 20; i++) await tick();
};
const value = (label, id, pValue) => ({ pID: { value: id, label }, pValue: String(pValue) });
const range = (label, id, min, max) => ({ pID: { value: id, label }, min: String(min), max: String(max) });
const P_LPF = { RTPC: { RTPCID: "P", rtpcType: { label: "GameParameter" }, ParamID: { value: 2, label: "LPF" }, pRTPCMgr: { AkRTPCGraphPoint: [{ From: 0, To: 0, Interp: { label: "Linear" } }, { From: 1, To: 30, Interp: { label: "Constant" } }] } } };

// b1's track: LPF 10 of its own and a range of -10..+20 on it (the catalog's
// two bundles, as the game has them), opened by P's curve; the segment b1:
// LPF 0..+50 and Volume -8..0; the playlist above it: HPF -20..+10 and nothing
// else, so its HPF is only randomised.
function ranged(w) {
  w.nodes.tb1 = {
    pProps: [{ AkPropBundle: value("LPF", 2, 10) }, { AkPropBundle: range("LPF", 2, -10, 20) }],
    pRTPCMgr: P_LPF,
  };
  w.nodes.b1.pProps = [{ AkPropBundle: [range("LPF", 2, 0, 50), range("Volume", 0, -8, 0)] }];
  w.nodes.PB.pProps = { AkPropBundle: range("HPF", 3, -20, 10) };
  return w;
}
// A voice record as MusicEngine.voices() gives it, times in samples.
const rec = (o = {}) => {
  const v = { id: "v1", lane: "l1", root: "MUSIC", kind: "segment", role: "start", segment: "b1", takes: { tb1: 0 }, silent: false, origin: 0, start: 0, entryAt: 0, exitAt: S(8), stopAt: S(8), endAt: S(8), points: null, sync: null, planned: false, held: false, committed: true, ...o };
  v.offset = v.start - v.origin;
  v.points ??= [[v.start, 1, true]];
  return v;
};
function offlinePlayer(w) {
  const player = new Player(w.media, w.nodes, fakeAudio());
  player.ctx = new FakeOfflineContext(2, 48000 * 20, 48000);
  return player;
}
// A host on a real Player whose context renders offline, keyed by `seed`.
async function liveHost(w, seed) {
  const player = offlinePlayer(w);
  const host = new MusicHost({ player, ...w, seed, onError: (e) => { throw e; } });
  await host.activate();
  host.setBase(1);
  const sync = (voices, seconds) => {
    player.ctx.currentTime = seconds;
    host.sync(voices, S(seconds - 1));
  };
  return { host, player, sync };
}
async function playLive(w, seed, v = rec()) {
  const live = await liveHost(w, seed);
  live.sync([v], 0.2);
  await settle();
  live.sync([v], 0.3);
  const [voice] = live.player.voices;
  assert.ok(voice, "the voice plays");
  return { ...live, voice };
}
const filterOf = (voice, name) => voice.filters.find((f) => f.name === name);
const lastHz = (f) => f.param.events.at(-1)[1];

test("a voice's draws add up over its track and the objects above it, on volume and both filters", () => {
  const w = ranged(world()),
    player = offlinePlayer(w),
    keys = [];
  // Every draw at the middle of its range.
  const voice = player.schedule(player.prepare(w.segments.get("b1"), { tb1: 0 }), 1, 0, 0, {}, [], (key) => (keys.push(key), 0.5));
  assert.deepEqual(voice.offsets, { tb1: { LPF: 5 }, b1: { volume: -4, LPF: 25 }, PB: { HPF: -5 } });
  assert.deepEqual(keys.sort(), ["PB|HPF|0", "b1|LPF|0", "b1|volume|0", "tb1|LPF|0"], "one keyed draw per range");
  near(lastHz(filterOf(voice, "LPF")), cutoffHz("LPF", 10 + 5 + 25), "its own LPF 10, then the track's and the segment's draws");
  near(lastHz(filterOf(voice, "HPF")), cutoffHz("HPF", -5), "a filter that is only randomised still gets a stage");
  near(voice.layers.get("tb1").input.gain.value, amplitude(-4), "the segment's volume draw reaches the track's layer");
  // The lowest and the highest each range allows.
  const low = player.schedule(player.prepare(w.segments.get("b1"), { tb1: 0 }), 1, 0, 0, {}, [], () => 0);
  assert.deepEqual(low.offsets, { tb1: { LPF: -10 }, b1: { volume: -8, LPF: 0 }, PB: { HPF: -20 } });
});

test("a manual level replaces the track's draws as it replaces its authored level", () => {
  const w = ranged(world()),
    player = offlinePlayer(w);
  const voice = player.schedule(player.prepare(w.segments.get("b1"), { tb1: 0 }), 1, 0, 0, { levels: { tb1: -2 } }, [], () => 0.5);
  near(voice.layers.get("tb1").input.gain.value, amplitude(-2), "the listener's level");
});

test("the Library draws afresh each time playback starts", (t) => {
  const w = ranged(world()),
    player = offlinePlayer(w);
  const draws = [0.1, 0.9];
  let n = 0;
  t.mock.method(Math, "random", () => draws[Math.floor(n++ / 4)]);
  // As Player.play() schedules: no source of its own.
  const play = () => player.schedule(player.prepare(w.segments.get("b1"), { tb1: 0 }), 1, 0, 0, {});
  const first = play().offsets,
    second = play().offsets;
  near(first.tb1.LPF, -10 + 30 * 0.1, "the first play's draw");
  near(second.tb1.LPF, -10 + 30 * 0.9, "the next play's draw");
});

test("Music Logic: the same voice of the same session gets the same draws, live and in a render", async () => {
  const live = await playLive(ranged(world()), 7);
  const again = await playLive(ranged(world()), () => 7);
  assert.deepEqual(again.voice.offsets, live.voice.offsets, "after a seek, an undo or a reload: the same voice, the same draws");
  for (const [id, property, min, max] of [["tb1", "LPF", -10, 20], ["b1", "LPF", 0, 50], ["b1", "volume", -8, 0], ["PB", "HPF", -20, 10]]) {
    const x = live.voice.offsets[id][property];
    assert.ok(x >= min && x <= max, id + " " + property + " within its range: " + x);
  }
  // The render of the log: a voice of its own, from the same seed and voice.
  const made = [];
  class Recorder extends Player {
    constructor(...args) {
      super(...args);
      made.push(this);
    }
  }
  await live.host.render({ voices: [rec()], Context: FakeOfflineContext, Renderer: Recorder });
  const [rendered] = made[0].voices;
  assert.deepEqual(rendered.offsets, live.voice.offsets, "the render sounds what was heard");
  near(lastHz(filterOf(rendered, "LPF")), lastHz(filterOf(live.voice, "LPF")), "the same cutoff");
  near(rendered.layers.get("tb1").input.gain.value, live.voice.layers.get("tb1").input.gain.value, "the same level");
  // Another voice, or another session, draws anew.
  const other = await playLive(ranged(world()), 7, rec({ id: "v2" }));
  assert.notDeepEqual(other.voice.offsets, live.voice.offsets, "another voice");
  const reseeded = await playLive(ranged(world()), 8);
  assert.notDeepEqual(reseeded.voice.offsets, live.voice.offsets, "another seed");
});

test("Music Logic: a voice keeps its draws through changes of game sync", async () => {
  const { host, voice } = await playLive(ranged(world()), 7);
  const lpf = filterOf(voice, "LPF"),
    drawn = voice.offsets.tb1.LPF + voice.offsets.b1.LPF,
    gain = voice.layers.get("tb1").input.gain.value;
  near(lastHz(lpf), cutoffHz("LPF", 10 + drawn), "before the change");
  host.gameSync({ groups: {}, parameters: { P: 1 } });
  near(lastHz(lpf), cutoffHz("LPF", 10 + 30 + drawn), "P opens its curve's 30 on top of the draws");
  host.gameSync({ groups: {}, parameters: { P: 0 } }, { immediate: true });
  near(lastHz(lpf), cutoffHz("LPF", 10 + drawn), "set at once, back where it was");
  assert.equal(voice.layers.get("tb1").input.gain.value, gain, "the layer's level is untouched");
  assert.equal(filterOf(voice, "LPF").offset, drawn, "never drawn again");
});
