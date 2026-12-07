// Audio host for Music Logic: turns the emulator's schedule (voice records
// from MusicEngine.voices(), times in samples) into Web Audio through a
// Player. It never decides musical timing: audio that is late starts late,
// part-way in. Simulation time t lands on the audio clock at base + t / RATE.
//
//   new MusicHost({ player, nodes, segments, media, warmBytes, onError, onNote })
//   sync(voices, simNow)   every UI tick, with the engine's full voice list
//   want(voices)           start loading audio for voices (a fork's, say)
//   prewarm(items)         decode ahead [{ segment, takes }] within warmBytes
//   render({ voices, syncChanges, initialSync, ... })  offline stereo mix
//   busy                   "Rendering the log…" while any render() runs, else
//                          null (the latest render call clears it)
//
// The mix settings (state transitions, parameter defaults) are read from
// player.settings, the game sync in force from player.sync. A game sync's
// glides (parameters moving over time, MusicEngine.gameSync()) reach the
// player with their times on the audio clock, as Player.gameSync expects.
import { Player, refreshFaders } from "./engine.js";
import { LEAD, MARGIN, toSeconds } from "./music-engine.js";
import { silenceFrom, valueAt } from "./music-engine-envelope.js";
import { evictions, placement, recordings, renderSpan, renderSteps, trimSilence, voiceSync, warmPlan } from "./music-host-policy.js";
import { segmentName } from "./music-session-names.js";
import { copySync as clone, timedGlides } from "./music-session-sync.js";
import { ancestors, syncAt, syncDb } from "./wwise.js";

const AHEAD = toSeconds(LEAD), // audio nodes are created this long before they sound
  SOONEST = toSeconds(MARGIN), // how soon after now a late voice starts
  AFTER = 0.1, // a finished voice is ended this long after its stop
  SPARE = 16; // loads kept that no listed voice uses (want() look-ahead)
const num = (x) => Number(x) || 0;
const keyOf = (v) => v.segment + "|" + JSON.stringify(v.takes ?? {});
const idOf = (segment) => (typeof segment === "object" ? segment?.id : segment);

function automate(param, points, now) {
  const t0 = Math.max(now, points[0]?.[0] ?? now);
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now);
  else param.cancelScheduledValues(now);
  param.setValueAtTime(valueAt(points, t0), t0);
  for (const [t, v, jump] of points)
    if (t > t0)
      if (jump) param.setValueAtTime(v, t);
      else param.linearRampToValueAtTime(v, t);
}
// A voice's envelope in samples, silent from its stop when that cuts the piece.
function envelope(v) {
  return v.stopAt < v.endAt ? silenceFrom(v.points, v.stopAt) : v.points;
}

export class MusicHost {
  constructor({ player, nodes = {}, segments = new Map(), media = {}, warmBytes = 0, onError = (e) => console.error(e), onNote = () => {} }) {
    Object.assign(this, { player, nodes, segments, media, onError, onNote });
    this.base = 0;
    this.loads = new Map(); // segment|takes → { done, prepared, failed }
    this.sounding = new Map(); // voice id → { voice, segment, stopAt, stamp }
    this.played = new Set(); // voice ids already created (never twice)
    this.broken = new Set(); // voice ids whose audio could not be scheduled
    this.noted = new Set();
    this.busy = null;
    this.renderToken = 0;
    // Memory allowed for audio decoded ahead; 0 = off.
    this.warmBytes = warmBytes;
    this.warm = { key: null, queue: [], wanted: new Set(), pinned: new Map(), current: null };
    if (player) player.pinned = this.warm.pinned;
  }

  // ── Transport ──────────────────────────────────────────────────────────
  now() {
    return this.player?.ctx?.currentTime ?? 0;
  }
  async activate() {
    await this.player.activate?.();
  }
  async suspend() {
    await this.player.ctx?.suspend?.();
  }
  async resume() {
    if (this.player.ctx) await this.player.ctx.resume?.();
    else await this.player.activate?.();
  }
  setBase(seconds) {
    this.base = num(seconds);
  }
  seconds(t) {
    return this.base + toSeconds(t);
  }

  // ── Loading ────────────────────────────────────────────────────────────
  want(voices) {
    for (const v of voices ?? []) if (v && !v.silent) this.load(v);
  }
  ready(v) {
    if (!v) return false;
    return !!v.silent || !!this.loads.get(keyOf(v))?.done;
  }
  load(v) {
    const key = keyOf(v),
      hit = this.loads.get(key);
    if (hit) {
      this.loads.delete(key);
      this.loads.set(key, hit);
      return hit;
    }
    const l = { done: false, prepared: null, failed: null };
    this.loads.set(key, l);
    const fail = (e) => {
      l.done = true;
      l.failed = String(e?.message ?? e);
      this.report(e, "load|" + key, "Could not load the audio for " + this.segmentName(v.segment) + "; it plays silently");
      this.pump();
    };
    try {
      const segment = this.segments.get(v.segment);
      if (!segment) throw Error("Missing segment " + v.segment);
      const r = this.player.prepare(segment, v.takes ?? {});
      if (r && typeof r.then === "function")
        r.then((p) => {
          l.prepared = p;
          l.done = true;
          this.pump();
        }, fail);
      else {
        l.prepared = r;
        l.done = true;
      }
    } catch (e) {
      fail(e);
    }
    return l;
  }
  // True while audio a voice needs is still loading: it goes before decoding ahead.
  loading() {
    for (const l of this.loads.values()) if (!l.done) return true;
    return false;
  }

  // ── The schedule ───────────────────────────────────────────────────────
  sync(voices, simNow) {
    const listed = new Map(),
      keys = new Set();
    for (const v of voices ?? []) {
      if (!v) continue;
      listed.set(v.id, v);
      try {
        this.place(v, keys);
      } catch (e) {
        this.broken.add(v.id);
        this.report(e, "voice|" + v.id, "Could not play " + this.segmentName(v.segment) + ": " + (e?.message ?? e));
      }
    }
    const now = this.now();
    for (const [id, s] of this.sounding) {
      const gone = !listed.has(id) && !(simNow >= s.stopAt);
      if (gone || now >= this.seconds(s.stopAt) + AFTER) this.release(id);
    }
    for (const id of this.played) if (!listed.has(id) && !this.sounding.has(id)) this.played.delete(id);
    for (const id of this.broken) if (!listed.has(id)) this.broken.delete(id);
    for (const key of evictions(this.loads, keys, SPARE)) this.loads.delete(key);
    this.pump();
  }
  place(v, keys) {
    if (v.silent) return;
    keys.add(keyOf(v));
    const load = this.load(v),
      s = this.sounding.get(v.id);
    if (s) {
      const stamp = JSON.stringify([v.points, v.stopAt, v.endAt]);
      if (stamp !== s.stamp) {
        s.stamp = stamp;
        s.stopAt = v.stopAt;
        automate(s.voice.master.gain, this.timed(envelope(v)), this.now());
      }
      return;
    }
    if (!v.committed || v.held || v.planned || !load.done || load.failed) return;
    if (this.played.has(v.id) || this.broken.has(v.id)) return;
    // The engine already starts new material MARGIN after it decides, so
    // only a start the clock has passed is moved.
    const at = placement({
      now: this.now(),
      start: this.seconds(v.start),
      stop: this.seconds(v.stopAt),
      offset: toSeconds(v.offset),
      ahead: AHEAD,
      soonest: SOONEST,
    });
    if (!at) return;
    const { start, offset } = at;
    this.played.add(v.id);
    const voice = this.player.schedule(load.prepared, start, offset, 0, {});
    this.sounding.set(v.id, {
      voice,
      segment: v.segment,
      stopAt: v.stopAt,
      stamp: JSON.stringify([v.points, v.stopAt, v.endAt]),
    });
    automate(voice.master.gain, this.timed(envelope(v)), start);
  }
  timed(points) {
    return points.map(([t, g, j]) => [this.seconds(t), g, j]);
  }
  release(id) {
    const s = this.sounding.get(id);
    this.sounding.delete(id);
    if (!s) return;
    try {
      this.player.end(s.voice);
    } catch (e) {
      this.onError?.(e);
    }
  }
  halt() {
    for (const id of [...this.sounding.keys()]) this.release(id);
    this.played.clear();
    this.broken.clear();
    for (const [key, load] of this.loads) if (load.failed) this.loads.delete(key);
  }

  // ── The mix ────────────────────────────────────────────────────────────
  // `sync` as MusicEngine.gameSync() gives it; glide times become audio time.
  gameSync(sync, { immediate = false } = {}) {
    try {
      sync = timedGlides(sync, (t) => this.seconds(t));
      if (!immediate) return void this.player.gameSync(sync);
      this.player.sync = sync;
      const now = this.now(),
        settings = this.player.settings,
        glidePath = (id, s, t) => this.player.glidePath?.(id, s, t);
      for (const { voice } of this.sounding.values())
        if (!voice.custom) refreshFaders(voice, { nodes: this.nodes, sync, settings, now, glidePath });
    } catch (e) {
      this.report(e, null, "Something went wrong: " + (e?.message ?? e));
    }
  }
  layers(voiceId) {
    const s = this.sounding.get(voiceId);
    if (!s?.voice) return null;
    const sync = syncAt(this.player.sync, this.now()),
      settings = this.player.settings;
    const lineage = ancestors(s.segment, this.nodes).reduce(
      (sum, id) => sum + syncDb(id, this.nodes, sync, settings),
      0,
    );
    const ids = [...(s.voice.layers?.keys() ?? [])];
    return {
      total: ids.length,
      audible: ids.filter((id) => lineage + syncDb(id, this.nodes, sync, settings) > -60).length,
    };
  }

  // ── Decoding ahead ─────────────────────────────────────────────────────
  // The recordings a piece needs for the given takes, with their decoded size.
  recordings(segment, takes) {
    return recordings(segment, takes, this.media, this.player?.ctx?.sampleRate ?? 48000);
  }
  // Decodes the given pieces' recordings so they are heard at their moment
  // instead of after a loading pause: one recording at a time, in the order
  // given, only up to the memory allowance, never while a needed load runs.
  prewarm(items = []) {
    const warm = this.warm;
    if (!this.warmBytes || typeof this.player?.buffer !== "function") return;
    const key = JSON.stringify(items.map((i) => [idOf(i.segment), i.takes ?? null]));
    if (warm.key !== key) {
      const needs = items.map((item) =>
        this.recordings(typeof item.segment === "object" ? item.segment : this.segments.get(item.segment), item.takes),
      );
      const plan = warmPlan(needs, this.warmBytes, warm);
      warm.key = key;
      warm.wanted = new Set(plan.wanted.keys());
      warm.queue = plan.queue;
      for (const path of plan.drop) warm.pinned.delete(path);
    }
    this.pump();
  }
  pump() {
    const warm = this.warm;
    if (!this.warmBytes || warm.current != null || !warm.queue.length || this.loading()) return;
    const path = warm.queue.shift();
    warm.current = path;
    let request;
    try {
      request = Promise.resolve(this.player.buffer(path));
    } catch (e) {
      request = Promise.reject(e);
    }
    request
      .then(
        (buffer) => {
          if (warm.wanted.has(path)) warm.pinned.set(path, buffer);
        },
        () => {},
      )
      .then(() => {
        if (warm.current === path) warm.current = null;
        this.pump();
      });
  }
  forget() {
    this.warm.key = null;
    this.warm.queue = [];
    this.warm.wanted = new Set();
    this.warm.pinned.clear();
  }

  // ── Offline render ─────────────────────────────────────────────────────
  // voices: every voice that sounded, times in samples from the log's start.
  // Each starts under its own sync; syncChanges [{ at, sync }] apply at `at`.
  async render({
    voices = [],
    syncChanges = [],
    initialSync,
    Context = globalThis.OfflineAudioContext,
    Renderer = Player,
    rate = 48000,
  } = {}) {
    const token = ++this.renderToken;
    this.busy = "Rendering the log…";
    try {
      const { items, first, end } = renderSpan(voices),
        at = (t) => toSeconds(t - first);
      const ctx = new Context(2, Math.ceil(toSeconds(end) * rate) + 1, rate);
      const r = new Renderer(this.media, this.nodes);
      r.settings = this.player?.settings ?? {};
      r.ctx = ctx;
      // Audio already decoded for live playback is reused when its rate matches.
      const own = r.buffer?.bind(r);
      const cached = (path) => {
        const b = this.player?.buffers?.get(path) ?? this.warm.pinned.get(path);
        return b && (!b.sampleRate || b.sampleRate === rate) ? b : null;
      };
      r.buffer = async (path) => cached(path) ?? own(path);
      let running = timedGlides(initialSync ?? clone(), at);
      r.sync = running;
      const change = ({ at: t, sync }) => {
        running = sync = timedGlides(sync, at);
        if (typeof r.gameSync === "function") r.gameSync(sync, at(t));
        else r.sync = sync;
      };
      const prepared = new Map();
      for (const step of renderSteps(items, syncChanges)) {
        if (step.change) {
          change(step.change);
          continue;
        }
        const v = step.voice;
        const segment = this.segments.get(v.segment);
        if (!segment) throw Error("Missing recorded segment " + v.segment);
        const key = keyOf(v);
        if (!prepared.has(key)) {
          try {
            prepared.set(key, await r.prepare(segment, v.takes ?? {}));
          } catch (cause) {
            throw Error(
              "Could not render " + this.segmentName(v.segment) + " (" + v.segment + "): " + (cause?.message ?? cause),
              { cause },
            );
          }
        }
        r.sync = voiceSync(v, running);
        const voice = r.schedule(prepared.get(key), at(v.start), toSeconds(v.offset), 0, {});
        r.sync = running;
        automate(
          voice.master.gain,
          envelope(v).map(([t, g, j]) => [at(t), g, j]),
          0,
        );
      }
      const buffer = await ctx.startRendering();
      const left = buffer.getChannelData(0);
      const right = buffer.getChannelData(1);
      // Keeps one frame for the encoder when the whole mix is silent.
      const { start, stop } = trimSilence(left, right);
      return [left.slice(start, stop).buffer, right.slice(start, stop).buffer];
    } finally {
      if (token === this.renderToken) this.busy = null;
    }
  }

  // ── Reporting ──────────────────────────────────────────────────────────
  // Reported once per key; never lets a listener's fault through.
  report(error, once, text) {
    if (once != null) {
      if (this.noted.has(once)) return;
      this.noted.add(once);
    }
    try {
      this.onNote?.(text);
    } catch {}
    try {
      this.onError?.(error);
    } catch {}
  }
  segmentName(id) {
    return segmentName(this.nodes, this.segments, id);
  }
}
