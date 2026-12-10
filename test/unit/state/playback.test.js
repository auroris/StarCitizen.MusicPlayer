import test from "node:test";
import { effect } from "@preact/signals-core";
import assert from "node:assert/strict";
import { CUE_DELAY, createPlayback, loopPlayhead } from "../../../src/state/playback.ts";

// Logs "render" each time the playback's reactive state changes.
function renders(playback, log) {
  let first = true;
  effect(() => {
    void [playback.running(), playback.playing(), playback.looping(), playback.auditioning(), playback.busy(), playback.storedPosition(), playback.duration()];
    if (first) first = false;
    else log.push("render");
  });
}

// Promise with its settle functions, for holding a play() open.
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class LocalPlayer {
  current = null;
  loopVoice = null;
  ctx = { currentTime: 0 };
  sync = { groups: {}, parameters: {} };
  calls = [];
  pending = [];
  stop() {
    this.calls.push(["stop"]);
    this.current = null;
    this.loopVoice = null;
  }
  play(segment, variants, at, mix) {
    this.calls.push(["play", segment.id, variants, at, mix]);
    const hold = deferred();
    this.pending.push(hold);
    return hold.promise.then(() => {
      this.current = { start: this.ctx.currentTime, offset: at, end: Infinity };
    });
  }
  loop(id, mix) {
    this.calls.push(["loop", id, mix]);
    const hold = deferred();
    this.pending.push(hold);
    return hold.promise;
  }
  mix(settings) {
    this.calls.push(["mix", settings]);
  }
  tick() {
    this.calls.push(["tick"]);
    const voice = this.current;
    if (voice && this.ctx.currentTime >= voice.end) {
      this.current = null;
      this.onEnded?.(voice);
    }
  }
}

class LocalAudio {
  duration = NaN;
  currentTime = 0;
  paused = false;
  onloadedmetadata = null;
  onended = null;
  constructor(url) {
    this.url = url;
    this.hold = deferred();
  }
  play() {
    return this.hold.promise;
  }
  pause() {
    this.paused = true;
  }
}

function setup({ selection = {}, player = new LocalPlayer() } = {}) {
  const log = [],
    audios = [];
  const sel = {
    selected: { id: "cue" },
    segment: { id: "seg", durationMs: 10000 },
    metadata: null,
    variants: { a: "take" },
    ...selection,
  };
  let mixes = 0;
  const playback = createPlayback({
    getPlayer: () => player,
    getSelection: () => sel,
    mix: () => ({ n: ++mixes }),
    makeAudio: (url) => {
      const audio = new LocalAudio(url);
      audios.push(audio);
      return audio;
    },
    onStatus: (text) => log.push("status:" + text),
  });
  renders(playback, log);
  return { playback, player, log, audios, sel };
}

const flush = () => new Promise((r) => setImmediate(r));

test("play loads, then mixes and reports Playing", async () => {
  const { playback, player, log } = setup();
  const done = playback.play(2);
  assert.equal(playback.busy(), true);
  assert.equal(playback.playing(), true);
  assert.deepEqual(log, ["status:Stopped", "render", "status:Loading layers…"]);
  player.pending[0].resolve();
  await done;
  assert.equal(playback.busy(), false);
  assert.deepEqual(player.calls.filter((c) => c[0] !== "stop"), [
    ["play", "seg", { a: "take" }, 2, { n: 1 }],
    ["mix", { n: 2 }],
  ]);
  assert.deepEqual(log.slice(3), ["status:Playing", "render"]);
});

test("play past the end starts from the top", async () => {
  const { playback, player } = setup();
  const done = playback.play(10);
  player.pending[0].resolve();
  await done;
  assert.equal(player.calls.find((c) => c[0] === "play")[3], 0);
});

test("a stale play continuation is dropped after stop", async () => {
  const { playback, player, log } = setup();
  const done = playback.play(0);
  playback.stop();
  const mark = log.length;
  player.pending[0].resolve();
  await done;
  assert.equal(player.calls.some((c) => c[0] === "mix"), false);
  assert.deepEqual(log.slice(mark), []);
  assert.equal(playback.busy(), false);
});

test("a stale play continuation is dropped after a second play", async () => {
  const { playback, player, log } = setup();
  const first = playback.play(0);
  const second = playback.play(3);
  player.pending[0].resolve();
  await first;
  assert.equal(playback.busy(), true);
  assert.equal(log.includes("status:Playing"), false);
  player.pending[1].resolve();
  await second;
  assert.equal(log.filter((l) => l === "status:Playing").length, 1);
  assert.equal(playback.busy(), false);
});

test("play waits for recording metadata and drops the run if stopped meanwhile", async () => {
  const meta = deferred();
  const { playback, player, sel } = setup({ selection: { segment: null, metadata: meta.promise } });
  const done = playback.play(0);
  playback.stop();
  sel.segment = { id: "file:x", durationMs: 5000 };
  meta.resolve(true);
  await done;
  assert.equal(player.calls.some((c) => c[0] === "play"), false);
});

test("play reads the segment the metadata set", async () => {
  const meta = deferred();
  const { playback, player, sel } = setup({ selection: { segment: null, metadata: meta.promise } });
  const done = playback.play(0);
  sel.segment = { id: "file:x", durationMs: 5000 };
  meta.resolve(true);
  await flush();
  player.pending[0].resolve();
  await done;
  assert.equal(player.calls.find((c) => c[0] === "play")[1], "file:x");
});

test("play rejects when the metadata is unavailable", async () => {
  const { playback, log } = setup({ selection: { segment: null, metadata: Promise.resolve(false) } });
  await assert.rejects(playback.play(0), /Recording metadata unavailable/);
  assert.equal(playback.busy(), false);
  assert.equal(log.at(-1), "render");
});

test("stop clears the audition, position and loading flag", async () => {
  const { playback, player, log, audios } = setup();
  playback.listen("a.wem");
  const audio = audios[0];
  playback.setPosition(4);
  playback.stop();
  assert.equal(audio.paused, true);
  assert.equal(playback.auditioning(), false);
  assert.equal(playback.storedPosition(), 0);
  assert.equal(playback.busy(), false);
  assert.equal(player.calls.at(-1)[0], "stop");
  assert.deepEqual(log.slice(-2), ["render", "status:Stopped"]);
});

test("stop renders only with a selection, and works before the player exists", () => {
  const log = [];
  const playback = createPlayback({
    getPlayer: () => undefined,
    getSelection: () => ({ selected: undefined }),
    mix: () => ({}),
    makeAudio: () => new LocalAudio(),
    onStatus: (text) => log.push("status:" + text),
  });
  renders(playback, log);
  playback.stop();
  assert.deepEqual(log, ["status:Stopped"]);
  assert.equal(playback.running(), false);
});

test("listen auditions the recording and reports it", async () => {
  const { playback, log, audios } = setup();
  const done = playback.listen("rec/a.wem");
  const audio = audios[0];
  assert.equal(audio.url, "/data/rec/a.wem");
  assert.equal(playback.auditioning(), true);
  assert.equal(playback.running(), true);
  audio.hold.resolve();
  await done;
  assert.deepEqual(log.slice(-2), ["render", "status:Auditioning recording"]);
  audio.duration = 30;
  audio.currentTime = 7;
  assert.equal(playback.position(), 7);
  assert.equal(playback.duration(), 30);
  audio.onended();
  assert.equal(playback.auditioning(), false);
  assert.deepEqual(log.slice(-2), ["render", "status:Playback finished"]);
});

test("a superseded audition's events are ignored", async () => {
  const { playback, log, audios } = setup();
  playback.listen("a.wem");
  const audio = audios[0];
  playback.stop();
  const mark = log.length;
  audio.onloadedmetadata();
  audio.onended();
  audio.hold.resolve();
  await flush();
  assert.deepEqual(log.slice(mark), []);
});

test("a rejected audition clears and rethrows only while current", async () => {
  const first = setup();
  const done = first.playback.listen("a.wem");
  first.audios[0].hold.reject(Error("blocked"));
  await assert.rejects(done, /blocked/);
  assert.equal(first.playback.auditioning(), false);
  assert.equal(first.log.at(-1), "render");

  const second = setup();
  const stale = second.playback.listen("a.wem");
  const audio = second.audios[0];
  second.playback.listen("b.wem");
  audio.hold.reject(Error("blocked"));
  await stale;
  assert.equal(second.playback.auditioning(), true);
});

test("applyMix restarts only when the takes changed during playback", async () => {
  const { playback, player, log } = setup();
  // Stopped: mixes in place either way.
  assert.equal(playback.applyMix(true), true);
  assert.equal(playback.applyMix(false), false);
  assert.deepEqual(player.calls.map((c) => c[0]), ["mix", "mix"]);

  player.current = { start: 0, offset: 1, end: Infinity };
  player.ctx.currentTime = 2;
  // Playing, gain-only change: mixes in place.
  assert.equal(playback.applyMix(false), false);
  assert.equal(player.calls.at(-1)[0], "mix");
  // Playing, takes changed: restarts where it is.
  player.calls.length = 0;
  assert.equal(playback.applyMix(true), true);
  assert.deepEqual(player.calls.map((c) => c[0]), ["stop", "play"]);
  assert.equal(player.calls[1][3], 3);
  assert.equal(log.includes("render"), true);
});

test("applyMix restarts a segment that is still loading", () => {
  const { playback, player } = setup();
  playback.play(1);
  player.calls.length = 0;
  assert.equal(playback.applyMix(true), true);
  assert.deepEqual(player.calls.map((c) => c[0]), ["stop", "play"]);
});

test("a failed restart from applyMix is reported", async () => {
  const { playback, player, log } = setup();
  player.current = { start: 0, offset: 0, end: Infinity };
  playback.applyMix(true);
  player.pending[0].reject(Error("decode failed"));
  await flush();
  assert.equal(log.includes("status:decode failed"), true);
});

test("seek moves an audition within its recording", async () => {
  const { playback, player, audios } = setup();
  playback.listen("a.wem");
  const audio = audios[0];
  playback.seek(5);
  assert.equal(audio.currentTime, 0, "no duration yet");
  audio.duration = 20;
  playback.seek(25);
  assert.equal(audio.currentTime, 20);
  playback.seek(-3);
  assert.equal(audio.currentTime, 0);
  assert.equal(player.calls.some((c) => c[0] === "play"), false);
});

test("seek while stopped only moves the position", () => {
  const { playback, player } = setup();
  playback.seek(6);
  assert.equal(playback.storedPosition(), 6);
  assert.equal(playback.elapsed(), 6);
  assert.equal(player.calls.length, 0);
});

test("seek while playing restarts there", () => {
  const { playback, player } = setup();
  player.current = { start: 0, offset: 0, end: Infinity };
  playback.seek(6);
  assert.deepEqual(player.calls.map((c) => c[0]), ["stop", "play"]);
  assert.equal(player.calls[1][3], 6);
});

test("pause keeps the position", () => {
  const { playback, player, log } = setup();
  player.current = { start: 1, offset: 2, end: Infinity };
  player.ctx.currentTime = 4;
  playback.pause();
  assert.equal(playback.storedPosition(), 5);
  assert.deepEqual(log.slice(-2), ["render", "status:Paused"]);
});

test("running() and its parts", async () => {
  const cases = [
    [{}, false, false, false, false],
    [{ current: {} }, true, true, false, false],
    [{ loopVoice: {} }, true, false, true, false],
    [{ busy: true }, true, true, false, false],
    [{ audition: true }, true, false, false, true],
  ];
  for (const [state, running, playing, looping, auditioning] of cases) {
    const { playback, player } = setup();
    if (state.busy) playback.play(0);
    if (state.audition) playback.listen("a.wem");
    player.current = state.current ?? null;
    player.loopVoice = state.loopVoice ?? null;
    assert.deepEqual(
      [playback.running(), playback.playing(), playback.looping(), playback.auditioning()],
      [running, playing, looping, auditioning],
      JSON.stringify(state),
    );
  }
});

test("toggle stops loops and auditions, pauses segments, else plays", () => {
  const { playback, player, log } = setup();
  player.loopVoice = { duration: 3 };
  playback.toggle();
  assert.equal(log.at(-1), "status:Stopped");
  assert.equal(log.at(-2), "render");
  player.current = { start: 0, offset: 0, end: Infinity };
  playback.toggle();
  assert.equal(log.at(-1), "status:Paused");
  playback.toggle();
  assert.equal(playback.busy(), true);
});

test("loop reports Looping unless superseded", async () => {
  const { playback, player, log } = setup();
  const done = playback.loop("part:1");
  assert.equal(playback.busy(), true);
  player.pending[0].resolve();
  await done;
  assert.equal(playback.busy(), false);
  assert.equal(log.at(-1), "status:Looping part:1");

  const stale = playback.loop("part:2");
  playback.stop();
  player.pending[1].resolve();
  await stale;
  assert.equal(log.includes("status:Looping part:2"), false);
});

test("tick resets the position when the player says the segment ended", () => {
  const { playback, player, log } = setup();
  player.onEnded = playback.ended;
  const voice = { start: 0, offset: 0, end: 10 };
  player.current = voice;
  playback.setPosition(3);
  assert.deepEqual(playback.tick(), { voice, loop: null, active: true });
  player.ctx.currentTime = 10;
  assert.deepEqual(playback.tick(), { voice: null, loop: null, active: false });
  assert.equal(playback.storedPosition(), 0);
  assert.deepEqual(log.slice(-2), ["render", "status:Playback finished"]);
});

test("playhead and duration follow a looping voice", () => {
  const { playback, player } = setup();
  player.loopVoice = { start: 1, duration: 8, sources: [{ loopStart: 2, loopEnd: 6 }] };
  player.ctx.currentTime = 10;
  assert.equal(playback.playhead(), 5);
  assert.equal(playback.duration(), 8);
  player.loopVoice = null;
  assert.equal(playback.duration(), 10);
});

test("settleGlides drops ended glides unless a segment is loading", () => {
  const { playback, player } = setup();
  player.ctx.currentTime = 5;
  player.sync.glides = { a: { end: 4 }, b: { end: 6 } };
  playback.settleGlides();
  assert.ok(player.sync.glides);
  player.ctx.currentTime = 6;
  playback.play(0);
  playback.settleGlides();
  assert.ok(player.sync.glides);
  playback.stop();
  playback.settleGlides();
  assert.equal(player.sync.glides, undefined);
});

test("loopPlayhead", () => {
  const table = [
    [1, 2, 6, 1],
    [5.5, 2, 6, 5.5],
    [6, 2, 6, 2],
    [7, 2, 6, 3],
    [6 + 4 * 3 + 1, 2, 6, 3],
    [9, 6, 6, 9],
    [9, 7, 6, 9],
  ];
  for (const [age, start, end, want] of table)
    assert.equal(loopPlayhead(age, start, end), want, `${age} ${start} ${end}`);
});

// ── Decoding for the selection ───────────────────────────────────────────
function cueing(selection = {}) {
  const calls = [],
    timers = [];
  const player = new LocalPlayer();
  player.cue = (segment, variants, at) => calls.push(["cue", segment.id, variants, at]);
  player.uncue = () => calls.push(["uncue"]);
  const sel = { selected: { id: "cue" }, segment: { id: "seg", durationMs: 10000 }, variants: { a: "take" }, ...selection };
  const playback = createPlayback({
    getPlayer: () => player,
    getSelection: () => sel,
    mix: () => ({}),
    onStatus() {},
    setTimeout: (fn, ms) => timers.push({ fn, ms, live: true }) - 1,
    clearTimeout: (id) => timers[id] && (timers[id].live = false),
  });
  const elapse = () => timers.filter((t) => t.live).forEach((t) => ((t.live = false), t.fn()));
  return { playback, player, calls, timers, sel, elapse };
}

test("a selection's decoding is called off at once and its opening decoded after a pause", () => {
  const { playback, calls, timers, sel, elapse } = cueing();
  playback.cue();
  assert.deepEqual(calls, [["uncue"]], "the old selection's audio goes now");
  assert.equal(timers.at(-1).ms, CUE_DELAY);
  assert.equal(CUE_DELAY, 250);
  // Paging on before the pause is over: only the last one is decoded.
  sel.segment = { id: "next", durationMs: 10000 };
  playback.cue();
  assert.equal(timers.filter((t) => t.live).length, 1);
  playback.setPosition(3);
  elapse();
  assert.deepEqual(calls, [["uncue"], ["uncue"], ["cue", "next", { a: "take" }, 3]]);
});

test("Play decodes for itself: a pending cue is dropped, and none is made while it plays", async () => {
  const { playback, player, calls, timers, elapse } = cueing();
  playback.cue();
  const playing = playback.play(0);
  assert.equal(timers.some((t) => t.live), false);
  player.pending[0].resolve();
  await playing;
  playback.cue();
  elapse();
  assert.deepEqual(calls.filter((c) => c[0] === "cue"), [], "it is playing: its audio is claimed already");
});

test("new takes cue again unless they restart what is playing; a selection without a piece cues nothing", () => {
  const { playback, calls, elapse, sel } = cueing();
  assert.equal(playback.applyMix(false), false);
  assert.deepEqual(calls, []);
  assert.equal(playback.applyMix(true), true);
  elapse();
  assert.deepEqual(calls, [["uncue"], ["cue", "seg", { a: "take" }, 0]]);
  sel.segment = null;
  playback.cue();
  elapse();
  assert.equal(calls.filter((c) => c[0] === "cue").length, 1);
});

test("leaving the Library stops it and lets go of the selection's audio", () => {
  const { playback, player, calls, timers } = cueing();
  playback.cue();
  calls.length = 0;
  playback.rest();
  assert.deepEqual(calls, [["uncue"]]);
  assert.equal(timers.some((t) => t.live), false);
  assert.ok(player.calls.some((c) => c[0] === "stop"));
});
