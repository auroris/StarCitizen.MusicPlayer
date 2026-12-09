// A deterministic stand-in for src/music-logic/host/host.ts: it keeps the voice
// records it is given, "starts" a committed one when it falls due and its
// audio is ready (part-way if that is late), and records every call.
import { RATE } from "../../src/music-logic/engine/engine.ts";
import { Holds } from "./music-host-fakes.js";

export class FakeHost {
  constructor() {
    this.t = 0;
    this.base = 0;
    this.voices = []; // started voices: { id: segment, key, start, offset (seconds), takes, points, stopAt }
    this.ended = [];
    this.syncs = [];
    this.wanted = new Set();
    this.prewarms = []; // what was guessed to come next, list by list
    this.hovers = []; // what the auditions pointed at would play
    this.renders = [];
    this.notReady = new Set();
    this.live = new Map();
    this.calls = { activate: 0, suspend: 0, resume: 0, halt: 0, forget: 0 };
    this.state = "running"; // the audio context's, as suspend() and resume() settle
    this.holds = new Holds();
  }
  // Holds suspend() or resume() open until the gate is released: see Holds.
  hold(name) {
    return this.holds.hold(name);
  }
  now() {
    return this.t;
  }
  async activate() {
    this.calls.activate++;
  }
  suspend() {
    this.calls.suspend++;
    return this.holds.run("suspend", () => (this.state = "suspended")) ?? Promise.resolve();
  }
  resume() {
    this.calls.resume++;
    return this.holds.run("resume", () => (this.state = "running")) ?? Promise.resolve();
  }
  setBase(seconds) {
    this.base = seconds;
  }
  want(voices) {
    for (const v of voices) this.wanted.add(v.segment);
  }
  ready(v) {
    return !!v.silent || !this.notReady.has(v.segment);
  }
  sync(voices, now) {
    const listed = new Set();
    for (const v of voices) {
      if (v.silent) continue;
      listed.add(v.id);
      const had = this.live.get(v.id);
      if (had) {
        Object.assign(had, { points: v.points, stopAt: v.stopAt, takes: v.committed ? had.takes : v.takes });
        continue;
      }
      // Created a second ahead at most, as the real host does.
      if (!v.committed || v.start - RATE > now || v.stopAt <= now || !this.ready(v)) continue;
      const at = Math.max(v.start, now);
      const voice = {
        id: v.segment,
        key: v.id,
        start: this.base + at / RATE,
        offset: (v.offset + at - v.start) / RATE,
        takes: v.takes,
        points: v.points,
        stopAt: v.stopAt,
      };
      this.voices.push(voice);
      this.live.set(v.id, voice);
    }
    for (const [id, voice] of this.live)
      if (!listed.has(id)) {
        this.ended.push(voice);
        this.live.delete(id);
      }
  }
  gameSync(sync, options) {
    this.syncs.push({ ...structuredClone(sync), immediate: !!options?.immediate });
  }
  halt() {
    this.calls.halt++;
    for (const voice of this.live.values()) this.ended.push(voice);
    this.live.clear();
  }
  layers(id) {
    return this.live.has(id) ? { total: 2, audible: 1 } : null;
  }
  prewarm(items, owner = "next") {
    (owner === "hover" ? this.hovers : this.prewarms).push(items);
  }
  forget() {
    this.calls.forget++;
  }
  render(args) {
    this.renders.push(args);
    return this.onRender ? this.onRender(args) : Promise.resolve([new ArrayBuffer(4), new ArrayBuffer(4)]);
  }
}
