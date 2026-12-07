// Fake audio for the music host and session tests.
import { Recordings } from "../../public/recordings.js";

// A store whose every recording decodes at once, whole: `seconds` of stereo.
export function fakeAudio(seconds = 100) {
  return new Recordings({
    read: async (path) => ({ bytes: path }),
    decode: async (path) => ({ path, sampleRate: 48000, length: seconds * 48000, numberOfChannels: 2, duration: seconds }),
    lanes: () => 8,
  });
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
    this.unprimed = new Set(); // segments whose audio is not decoded yet
    this.held = new Map();
    this.sync = { groups: {}, parameters: {} };
    this.settings = {};
  }
  activate() {
    this.calls.push("activate");
    const calls = this.calls;
    this.ctx ??= {
      currentTime: 0,
      sampleRate: 48000,
      suspend: async () => calls.push("suspend"),
      resume: async () => calls.push("resume"),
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
  claim(owner, items, rank) {
    this.claims.push([owner, items.map((i) => ({ segment: i.prepared.segment.id, at: i.at, until: i.until, ahead: i.ahead })), rank]);
  }
  release(owner) {
    this.claims.push([owner]);
  }
  primed(prepared) {
    return !this.unprimed.has(prepared.segment.id);
  }
  schedule(prepared, start, offset, fade, mix, tracks) {
    if (prepared.segment.unplayable) throw Error("no nodes");
    const voice = {
      id: prepared.segment.id,
      takes: prepared.takes,
      start,
      offset,
      ...(tracks && { tracks }),
      master: { gain: new Param() },
      volume: { gain: new Param() },
      layers: new Map(),
      faders: new Map(),
    };
    this.voices.push(voice);
    return voice;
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

// Just enough of an OfflineAudioContext for Player.schedule().
class Node {
  constructor() {
    this.gain = new Param();
  }
  connect(node) {
    return node;
  }
  disconnect() {}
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
    source.stop = () => {};
    this.sources.push(source);
    return source;
  }
  async startRendering() {
    return { getChannelData: () => new Float32Array(4) };
  }
}
