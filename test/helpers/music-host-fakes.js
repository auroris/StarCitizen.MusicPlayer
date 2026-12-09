// Fake audio for the music host and session tests.
import { Recordings } from "../../src/audio/recordings.ts";

// A store whose every recording decodes at once, whole: `seconds` of stereo.
export function fakeAudio(seconds = 100) {
  return new Recordings({
    read: async (path) => ({ bytes: path }),
    decode: async (path) => ({ path, sampleRate: 48000, length: seconds * 48000, numberOfChannels: 2, duration: seconds }),
    lanes: () => 8,
  });
}

// Opt-in holds on suspend() and resume(). hold(name) makes the calls of
// `name` from then on wait until the returned gate's release() (or reject
// with fail(error)), which also ends the hold. While anything is held or
// waiting, calls settle in the order they were made, as an AudioContext's
// do: a resume() made during a held suspend() settles after it. With no
// hold, run() settles at once and returns nothing, as before.
export class Holds {
  constructor() {
    this.gates = {};
    this.queue = null;
  }
  hold(name) {
    const waiting = [];
    const gate = {
      waiting,
      get pending() {
        return waiting.length;
      },
      release: () => {
        if (this.gates[name] === gate) delete this.gates[name];
        for (const w of waiting.splice(0)) w.resolve();
      },
      fail: (error) => {
        if (this.gates[name] === gate) delete this.gates[name];
        for (const w of waiting.splice(0)) w.reject(error);
      },
    };
    this.gates[name] = gate;
    return gate;
  }
  // Calls settle() when this call's turn comes; returns the promise the call
  // should return, or undefined when it settled at once.
  run(name, settle) {
    const gate = this.gates[name];
    if (!gate && !this.queue) {
      settle();
      return undefined;
    }
    const mine = gate && new Promise((resolve, reject) => gate.waiting.push({ resolve, reject }));
    const prior = this.queue;
    const turn = (async () => {
      await prior?.catch(() => {});
      await mine;
      settle();
    })();
    this.queue = turn;
    turn.then(
      () => this.queue === turn && (this.queue = null),
      () => this.queue === turn && (this.queue = null),
    );
    return turn;
  }
}

export class Param {
  constructor() {
    this.value = 1;
    this.events = [];
  }
  setValueAtTime(v, t) {
    this.events.push(["set", v, t]);
  }
  linearRampToValueAtTime(v, t) {
    this.events.push(["ramp", v, t]);
  }
  cancelScheduledValues(t) {
    this.events = this.events.filter((e) => e[2] < t);
  }
  cancelAndHoldAtTime(t) {
    this.cancelScheduledValues(t);
  }
}

export class FakePlayer {
  constructor() {
    this.voices = [];
    this.ended = [];
    this.syncs = [];
    this.prepared = [];
    this.calls = [];
    this.claims = []; // [owner, items, rank] as claimed; [owner] as released
    this.unprimed = new Set(); // segments (or "track=take" sub-tracks) whose audio is not decoded yet
    this.swapped = []; // [voice, swaps] as given to swap()
    this.held = new Map();
    this.sync = { groups: {}, parameters: {} };
    this.settings = {};
    this.holds = new Holds();
  }
  // Holds the context's suspend() or resume() open: see Holds.
  hold(name) {
    return this.holds.hold(name);
  }
  activate() {
    this.calls.push("activate");
    const { calls, holds } = this;
    this.ctx ??= {
      currentTime: 0,
      sampleRate: 48000,
      state: "running",
      suspend() {
        calls.push("suspend");
        return holds.run("suspend", () => (this.state = "suspended")) ?? Promise.resolve();
      },
      resume() {
        calls.push("resume");
        return holds.run("resume", () => (this.state = "running")) ?? Promise.resolve();
      },
    };
  }
  prepare(segment, takes) {
    this.prepared.push([segment.id, takes]);
    if (segment.broken) throw Error("This selection has no resolved audio.");
    if (!this.held.has(segment.id)) return { segment, takes };
    return new Promise((resolve, reject) =>
      this.held.set(segment.id, (fail) => (fail ? reject(Error("Missing audio: " + segment.id)) : resolve({ segment, takes }))),
    );
  }
  // A sub-track a switch track changes to, as Player.subTrack gives it.
  subTrack(prepared, track, take) {
    const memo = (prepared.subTracks ??= new Map());
    if (!memo.has(track + "=" + take)) memo.set(track + "=" + take, { segment: prepared.segment, takes: { ...prepared.takes, [track]: take }, sub: track + "=" + take });
    return memo.get(track + "=" + take);
  }
  claim(owner, items, rank) {
    this.claims.push([owner, items.map((i) => ({ segment: i.prepared.segment.id, ...(i.prepared.sub && { sub: i.prepared.sub }), at: i.at, until: i.until, ahead: i.ahead })), rank]);
  }
  release(owner) {
    this.claims.push([owner]);
  }
  primed(prepared) {
    return !this.unprimed.has(prepared.segment.id) && !this.unprimed.has(prepared.sub);
  }
  schedule(prepared, start, offset, fade, mix, swaps, random) {
    if (prepared.segment.unplayable) throw Error("no nodes");
    const voice = {
      id: prepared.segment.id,
      takes: prepared.takes,
      start,
      offset,
      random, // the source of its Randomizer draws
      ...(swaps && { swaps }),
      master: { gain: new Param() },
      volume: { gain: new Param() },
      layers: new Map(),
      faders: new Map(),
    };
    this.voices.push(voice);
    return voice;
  }
  swap(voice, swaps) {
    voice.swaps = swaps;
    this.swapped.push([voice, swaps]);
  }
  end(voice) {
    this.ended.push(voice);
  }
  stop() {}
  gameSync(sync) {
    this.syncs.push(sync);
    this.sync = sync;
  }
}

// Just enough of an OfflineAudioContext for Player.schedule(). Nodes keep
// what they were connected to (`outputs`), sources when they start and stop.
class Node {
  constructor() {
    this.gain = new Param();
    this.outputs = [];
  }
  connect(node) {
    this.outputs.push(node);
    return node;
  }
  disconnect() {
    this.outputs = [];
  }
}
export class FakeOfflineContext {
  static made = [];
  constructor(channels, length, sampleRate) {
    Object.assign(this, { channels, length, sampleRate, currentTime: 0 });
    this.sources = [];
    this.destination = new Node();
    FakeOfflineContext.made.push(this);
  }
  createGain() {
    return new Node();
  }
  createBiquadFilter() {
    const filter = Object.assign(new Node(), { frequency: new Param(), Q: new Param() });
    (this.filters ??= []).push(filter);
    return filter;
  }
  createBufferSource() {
    const source = new Node();
    source.start = (when, offset, duration) => Object.assign(source, { when, from: offset, duration });
    source.stop = (when = 0) => (source.stopped = when);
    this.sources.push(source);
    return source;
  }
  // Effects (engine-effects.js): delays, and LFOs with their periodic wave.
  createDelay(maxDelayTime) {
    const delay = Object.assign(new Node(), { delayTime: new Param(), maxDelayTime });
    delay.delayTime.value = 0;
    (this.delays ??= []).push(delay);
    return delay;
  }
  createPeriodicWave(real, imag, options) {
    return { real: [...real], imag: [...imag], options };
  }
  createOscillator() {
    const osc = Object.assign(new Node(), { frequency: new Param(), type: "sine" });
    osc.setPeriodicWave = (wave) => Object.assign(osc, { wave, type: "custom" });
    osc.start = (when = 0) => (osc.when = when);
    osc.stop = (when = 0) => (osc.stopped = when);
    (this.oscillators ??= []).push(osc);
    return osc;
  }
  async resume() {}
  async startRendering() {
    return { getChannelData: () => new Float32Array(4) };
  }
}
