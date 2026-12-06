// Fake audio for the music host tests (modelled on test/conductor.test.js).
import { world } from "./music-fixtures.js";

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
  schedule(prepared, start, offset) {
    if (prepared.segment.unplayable) throw Error("no nodes");
    const voice = {
      id: prepared.segment.id,
      takes: prepared.takes,
      start,
      offset,
      master: { gain: new Param() },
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

// Decodes on request, one promise per recording, resolved by finish(path).
// prepare() asks for its recordings the way Player does, pinned audio first.
export class DecodingPlayer extends FakePlayer {
  requests = [];
  waiting = new Map();
  constructor(media) {
    super();
    this.media = media;
  }
  buffer(path) {
    const held = this.pinned?.get(path);
    if (held) return Promise.resolve(held);
    this.requests.push(path);
    return new Promise((resolve) => this.waiting.set(path, () => resolve({ path })));
  }
  finish(path) {
    this.waiting.get(path)();
    return new Promise((resolve) => setImmediate(resolve));
  }
  async prepare(segment, takes) {
    this.prepared.push([segment.id, takes]);
    const paths = segment.tracks.flatMap((t) => t.clips.map((c) => this.media[c.sourceID]?.audio).filter(Boolean));
    await Promise.all(paths.map((p) => this.buffer(p)));
    return { segment, takes };
  }
}

// Every audible piece gets a recording of its own: 10 s of stereo, 3.84 MB decoded.
export function ownRecordings() {
  const w = world();
  for (const [id, segment] of w.segments) {
    const clip = segment.tracks[0].clips[0];
    if (clip.sourceID !== "m") continue;
    clip.sourceID = "r" + id;
    w.media["r" + id] = { audio: id + ".wav", durationSeconds: 10, channels: 2 };
    segment.tracks[0].clips = segment.tracks[0].clips.filter((x) => x.sourceID !== "m2");
    delete segment.tracks[0].trackType;
  }
  return w;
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
