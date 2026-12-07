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
import { Player } from "./engine.js";
import { LEAD, MARGIN, RATE, toSeconds } from "./music-engine.js";
import { groupDb, parameterDb, amplitude, ancestors, syncAt, syncDb } from "./wwise.js";

const AHEAD = toSeconds(LEAD), // audio nodes are created this long before they sound
  SOONEST = toSeconds(MARGIN), // how soon after now a late voice starts
  AFTER = 0.1, // a finished voice is ended this long after its stop
  SPARE = 16; // loads kept that no listed voice uses (want() look-ahead)
const num = (x) => Number(x) || 0;
const clone = (sync) => ({ groups: { ...sync?.groups }, parameters: { ...sync?.parameters } });
const keyOf = (v) => v.segment + "|" + JSON.stringify(v.takes ?? {});
const idOf = (segment) => (typeof segment === "object" ? segment?.id : segment);

// Gain breakpoints [time, gain, jump]; a non-jump point ramps from the one before.
function valueAt(points, t) {
  let value = 1;
  for (let i = 0; i < points.length; i++) {
    const [at, v, jump] = points[i];
    if (at > t) {
      if (!jump && i > 0) {
        const [a0] = points[i - 1];
        return value + ((v - value) * (t - a0)) / (at - a0 || 1);
      }
      return value;
    }
    value = v;
  }
  return value;
}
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
// A game sync with its glide times (samples) mapped through `time`.
function timedGlides(sync, time) {
  if (!sync?.glides) return sync;
  const glides = {};
  for (const [id, g] of Object.entries(sync.glides)) glides[id] = { ...g, start: time(g.start), end: time(g.end) };
  return { ...sync, glides };
}
// A voice's envelope in samples, silent from its stop when that cuts the piece.
function envelope(v) {
  if (!(v.stopAt < v.endAt)) return v.points;
  return [
    ...v.points.filter(([t]) => t < v.stopAt),
    [v.stopAt, valueAt(v.points, v.stopAt), false],
    [v.stopAt, 0, true],
  ];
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
    // Oldest first: loads no listed voice uses beyond the SPARE most recent.
    const unused = [...this.loads.keys()].filter((k) => !keys.has(k));
    for (const key of unused) if (this.loads.get(key)?.failed) this.loads.delete(key);
    for (const key of unused.slice(0, Math.max(0, unused.length - SPARE))) this.loads.delete(key);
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
    const now = this.now(),
      stop = this.seconds(v.stopAt);
    let start = this.seconds(v.start),
      offset = toSeconds(v.offset);
    if (start - now > AHEAD) return;
    // The engine already starts new material MARGIN after it decides, so
    // only a start the clock has passed is moved.
    if (start < now) {
      offset += now + SOONEST - start;
      start = now + SOONEST;
    }
    if (start >= stop - 0.01) return;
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
        settings = this.player.settings;
      for (const { voice } of this.sounding.values()) {
        if (voice.custom) continue;
        for (const [id, fader] of voice.faders ?? []) {
          const state = voice.stateFaders?.get(id);
          if (state) state.set(amplitude(groupDb(id, this.nodes, sync)), now);
          const db = state ? parameterDb : syncDb;
          fader.set(amplitude(db(id, this.nodes, syncAt(sync, now), settings)), now);
          const path = this.player.glidePath?.(id, sync, now);
          if (path) fader.follow(path, now);
        }
      }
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
    const found = new Map(),
      rate = this.player?.ctx?.sampleRate ?? 48000;
    for (const track of segment?.tracks ?? []) {
      const sub = takes?.[track.id] ?? track.clips[0]?.trackID;
      for (const clip of track.clips) {
        const info = this.media[clip.sourceID],
          path = clip.audio || info?.audio;
        if (clip.trackID !== sub || !path || info?.silent) continue;
        found.set(path, num(info?.durationSeconds) * rate * (num(info?.channels) || 2) * 4);
      }
    }
    return found;
  }
  // Decodes the given pieces' recordings so they are heard at their moment
  // instead of after a loading pause: one recording at a time, in the order
  // given, only up to the memory allowance, never while a needed load runs.
  prewarm(items = []) {
    const warm = this.warm;
    if (!this.warmBytes || typeof this.player?.buffer !== "function") return;
    const key = JSON.stringify(items.map((i) => [idOf(i.segment), i.takes ?? null]));
    if (warm.key !== key) {
      const wanted = new Map();
      let total = 0;
      for (const item of items) {
        const segment = typeof item.segment === "object" ? item.segment : this.segments.get(item.segment);
        const needs = this.recordings(segment, item.takes);
        let extra = 0;
        for (const [path, bytes] of needs) if (!wanted.has(path)) extra += bytes;
        if (total + extra > this.warmBytes) continue;
        total += extra;
        for (const [path, bytes] of needs) wanted.set(path, bytes);
      }
      warm.key = key;
      warm.wanted = new Set(wanted.keys());
      warm.queue = [...wanted.keys()].filter((p) => !warm.pinned.has(p) && p !== warm.current);
      for (const path of [...warm.pinned.keys()]) if (!wanted.has(path)) warm.pinned.delete(path);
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
      const items = voices
        .filter((v) => v && !v.silent && v.stopAt > v.start)
        .sort((a, b) => a.start - b.start);
      const first = Math.min(0, ...items.map((v) => v.start)),
        end = Math.max(RATE, ...items.map((v) => v.stopAt)) - first,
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
      const changes = [...syncChanges].sort((a, b) => a.at - b.at);
      let running = timedGlides(initialSync ?? clone(), at),
        k = 0;
      r.sync = running;
      const change = ({ at: t, sync }) => {
        running = sync = timedGlides(sync, at);
        if (typeof r.gameSync === "function") r.gameSync(sync, at(t));
        else r.sync = sync;
      };
      const prepared = new Map();
      for (const v of items) {
        while (k < changes.length && changes[k].at <= v.start) change(changes[k++]);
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
        r.sync = v.sync && v.start >= v.entryAt
          ? { ...v.sync, glides: running.glides }
          : running;
        const voice = r.schedule(prepared.get(key), at(v.start), toSeconds(v.offset), 0, {});
        r.sync = running;
        automate(
          voice.master.gain,
          envelope(v).map(([t, g, j]) => [at(t), g, j]),
          0,
        );
      }
      while (k < changes.length) change(changes[k++]);
      const buffer = await ctx.startRendering();
      const left = buffer.getChannelData(0);
      const right = buffer.getChannelData(1);
      let start = 0;
      let stop = left.length;
      // Keep one frame for the encoder when the whole mix is silent.
      while (start < stop - 1 && left[start] === 0 && right[start] === 0) start++;
      while (stop > start + 1 && left[stop - 1] === 0 && right[stop - 1] === 0) stop--;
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
    const parent = this.nodes[id]?.parent?.[0],
      kids = (this.nodes[parent]?.children ?? []).filter((k) => this.segments.has(k));
    const i = kids.indexOf(id);
    return i >= 0 && kids.length > 1 ? "Part " + (i + 1) + " of " + kids.length : "Part 1";
  }
}
