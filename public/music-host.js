// Audio host for Music Logic: turns the emulator's schedule (voice records
// from MusicEngine.voices(), times in samples) into Web Audio through a
// Player. It never decides musical timing: audio that is late starts late,
// part-way in. Simulation time t lands on the audio clock at base + t / RATE.
//
//   new MusicHost({ player, nodes, segments, media, onError, onNote })
//   sync(voices, simNow)   every UI tick, with the engine's full voice list
//   want(voices)           the voices about to come (a fork's, say): their
//                          audio is decoded with that of the voices listed
//   prewarm(items, owner)  a guess at what comes after: the opening of
//                          [{ segment, takes, offset }] is decoded once
//                          nothing playing waits for audio
//   render({ voices, syncChanges, initialSync, ... })  offline stereo mix
//
// Audio is decoded in pieces by the player's store (public/recordings.js)
// and kept only while claimed. The host claims in the order things are
// needed, whatever the audio is read from and however slowly: what its
// voices sound in the next seconds ("playing"), then the guesses, an option
// the listener points at ("hover") and what the music would go on to by
// itself ("next"), and only then the remainder of what plays ("rest"). So a
// source that barely keeps up still has the next piece's opening before the
// music gets there. A claim replaced or let go takes its decoding and its
// audio with it.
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
import { claimFrom, placement, renderSpan, renderSteps, trimSilence, voiceParts, voiceSync } from "./music-host-policy.js";
import { segmentName } from "./music-session-names.js";
import { copySync as clone, timedGlides } from "./music-session-sync.js";
import { ancestors, syncAt, syncDb } from "./wwise.js";

const AHEAD = toSeconds(LEAD), // audio nodes are created this long before they sound
  SOONEST = toSeconds(MARGIN), // how soon after now a late voice starts
  AFTER = 0.1, // a finished voice is ended this long after its stop
  OPENING = 10, // seconds of a guessed piece that are decoded
  NEAR = 20, // seconds of what plays that are decoded before any guess
  RANK = { playing: 0, hover: 2, next: 3, rest: 4 }; // the Library's own track is 1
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
  constructor({ player, nodes = {}, segments = new Map(), media = {}, onError = (e) => console.error(e), onNote = () => {} }) {
    Object.assign(this, { player, nodes, segments, media, onError, onNote });
    this.base = 0;
    this.loads = new Map(); // segment|takes → { done, prepared, failed }
    this.sounding = new Map(); // voice id → { voice, parts, segment, stopAt, stamp }
    this.switchTracks = new Map(); // segment id → its switch tracks' ids
    this.played = new Set(); // voice ids already created (never twice)
    this.broken = new Set(); // voice ids whose audio could not be scheduled
    this.noted = new Set();
    this.busy = null;
    this.renderToken = 0;
    this.listed = []; // the voices of the last sync()
    this.ahead = new Map(); // load key → the voice last asked for with want()
    this.claimed = {}; // owner → what was last claimed, as a string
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
    this.ahead = new Map();
    for (const v of voices ?? [])
      if (v && !v.silent) {
        this.load(v);
        this.ahead.set(keyOf(v), v);
      }
    this.claim();
  }
  // True once a voice can start: the audio it sounds first is decoded. A
  // voice whose audio cannot be had is ready too: it plays silently.
  ready(v) {
    if (!v) return false;
    if (v.silent) return true;
    const load = this.loads.get(keyOf(v));
    return !!load?.done && this.primed(load, v);
  }
  // Seconds into its piece that a voice is now, or starts.
  position(v) {
    return toSeconds(v.offset) + Math.max(0, this.now() - this.seconds(v.start));
  }
  primed(load, v) {
    if (load.failed || !load.prepared) return true;
    const error = this.player.failure?.(load.prepared);
    if (error) {
      load.failed = String(error?.message ?? error);
      this.report(error, "load|" + keyOf(v), "Could not load the audio for " + this.segmentName(v.segment) + "; it plays silently");
      return true;
    }
    return this.player.primed?.(load.prepared, this.position(v)) ?? true;
  }
  // What is playing and about to: all it has still to sound, the voices
  // listed before those only asked for. The next NEAR seconds of each go
  // first; what lies beyond waits until the guesses have their openings.
  claim() {
    const items = [],
      seen = new Set();
    const add = (v, at) => {
      const load = this.loads.get(keyOf(v));
      if (!load?.prepared || load.failed) return;
      const item = claimFrom(v, at);
      const key = keyOf(v) + "|" + item.at + "|" + item.until;
      if (seen.has(key)) return;
      seen.add(key);
      items.push({ ...item, prepared: load.prepared, ahead: true });
    };
    const playing = new Set(this.listed.map((v) => v.id));
    for (const v of this.listed) {
      add(v, this.position(v));
      // A switch track's sub-tracks to come are other audio than the voice's own.
      for (const part of this.partsOf(v)) if (part.gain) add(part.of, this.position(part.of));
    }
    for (const v of this.ahead.values()) if (!playing.has(v.id)) add(v, toSeconds(v.offset));
    const key = [...seen].join("\n");
    this.stake("playing", items.map((i) => ({ ...i, until: Math.min(i.until, i.at + NEAR) })), key);
    this.stake("rest", items.filter((i) => i.until > i.at + NEAR).map((i) => ({ ...i, at: i.at + NEAR })), key);
  }
  // Claims `items` under `owner` unless that is what it holds already.
  stake(owner, items, key) {
    if (this.claimed[owner] === key) return;
    this.claimed[owner] = key;
    this.player.claim?.(owner, items, RANK[owner]);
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
    };
    try {
      const segment = this.segments.get(v.segment);
      if (!segment) throw Error("Missing segment " + v.segment);
      const r = this.player.prepare(segment, v.takes ?? {});
      if (r && typeof r.then === "function")
        r.then((p) => {
          l.prepared = p;
          l.done = true;
          delete this.claimed.playing;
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
    // Only what plays or was asked for is kept: the rest goes, audio and all.
    for (const key of [...this.loads.keys()]) if (!keys.has(key) && !this.ahead.has(key)) this.loads.delete(key);
    this.listed = [...listed.values()].filter((v) => !v.silent);
    this.claim();
  }
  place(v, keys) {
    if (v.silent) return;
    keys.add(keyOf(v));
    const load = this.load(v),
      s = this.sounding.get(v.id),
      switched = this.switched(v.segment);
    if (s) {
      const stamp = JSON.stringify([v.points, v.stopAt, v.endAt]);
      if (stamp !== s.stamp) {
        s.stamp = stamp;
        s.stopAt = v.stopAt;
        for (const voice of [s.voice, ...[...s.parts.values()].map((p) => p.voice)])
          automate(voice.master.gain, this.timed(envelope(v)), this.now());
      }
      if (switched.length) this.placeParts(s, v, switched, keys);
      return;
    }
    if (!v.committed || v.held || v.planned || !load.done || load.failed) return;
    if (this.played.has(v.id) || this.broken.has(v.id)) return;
    if (!this.primed(load, v) || load.failed) return;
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
    const voice = switched.length
      ? this.player.schedule(load.prepared, start, offset, 0, {}, { except: switched })
      : this.player.schedule(load.prepared, start, offset, 0, {});
    const sounding = {
      voice,
      parts: new Map(), // a switch track's sub-tracks: key → { voice, stamp }
      segment: v.segment,
      stopAt: v.stopAt,
      stamp: JSON.stringify([v.points, v.stopAt, v.endAt]),
    };
    this.sounding.set(v.id, sounding);
    automate(voice.master.gain, this.timed(envelope(v)), start);
    if (switched.length) this.placeParts(sounding, v, switched, keys);
  }
  // The ids of a segment's switch tracks: each plays as a voice of its own,
  // so its sub-track can change part-way (music-host-policy.js: voiceParts).
  switched(segmentId) {
    if (!this.switchTracks.has(segmentId))
      this.switchTracks.set(segmentId, (this.segments.get(segmentId)?.tracks ?? []).filter((t) => this.nodes[t.id]?.SwitchParams).map((t) => t.id));
    return this.switchTracks.get(segmentId);
  }
  // True when a track's sub-track has audio ("-1", or one without clips, is silence).
  audible(segmentId, track, take) {
    const t = this.segments.get(segmentId)?.tracks.find((x) => x.id === track);
    return !!t?.clips.some((c) => c.trackID === take && (c.audio || this.media[c.sourceID]?.audio));
  }
  // A voice's switch-track parts that have audio, each with the voice record
  // that stands for it (`of`: its takes, where it starts and stops).
  partsOf(v) {
    const switched = v.silent ? [] : this.switched(v.segment);
    if (!switched.length) return [];
    return voiceParts(v, switched)
      .filter((p) => p.track && this.audible(v.segment, p.track, p.take))
      .map((p) => ({ ...p, of: { ...v, takes: p.takes, start: p.start, offset: p.offset, stopAt: Math.min(v.stopAt, p.until) } }));
  }
  // Creates the switch-track parts due, follows their fades as swaps come
  // and go, and ends those a change of mind took away.
  placeParts(s, v, switched, keys) {
    const now = this.now(),
      wanted = new Set();
    for (const p of voiceParts(v, switched)) if (p.track) wanted.add(p.key);
    for (const p of this.partsOf(v)) {
      const of = p.of,
        load = this.load(of),
        had = s.parts.get(p.key),
        stamp = JSON.stringify(p.gain);
      keys.add(keyOf(of));
      if (had) {
        if (had.stamp !== stamp) {
          had.stamp = stamp;
          automate(had.voice.volume.gain, this.timed(p.gain ?? [[p.start, 1, true]]), now);
        }
        continue;
      }
      if (!load.done || load.failed || !this.primed(load, of)) continue;
      const at = placement({
        now,
        start: this.seconds(p.start),
        stop: this.seconds(Math.min(v.stopAt, p.until)),
        offset: toSeconds(p.offset),
        ahead: AHEAD,
        soonest: SOONEST,
      });
      if (!at) continue;
      const voice = this.player.schedule(load.prepared, at.start, at.offset, 0, {}, p.tracks);
      automate(voice.master.gain, this.timed(envelope(v)), at.start);
      if (p.gain) automate(voice.volume.gain, this.timed(p.gain), at.start);
      s.parts.set(p.key, { voice, stamp });
    }
    for (const [key, part] of s.parts)
      if (!wanted.has(key)) {
        s.parts.delete(key);
        this.end(part.voice);
      }
  }
  end(voice) {
    try {
      this.player.end(voice);
    } catch (e) {
      this.onError?.(e);
    }
  }
  timed(points) {
    return points.map(([t, g, j]) => [this.seconds(t), g, j]);
  }
  release(id) {
    const s = this.sounding.get(id);
    this.sounding.delete(id);
    if (!s) return;
    for (const voice of [s.voice, ...[...s.parts.values()].map((p) => p.voice)]) this.end(voice);
  }
  halt() {
    for (const id of [...this.sounding.keys()]) this.release(id);
    this.played.clear();
    this.broken.clear();
    this.listed = [];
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
      for (const s of this.sounding.values())
        for (const voice of [s.voice, ...[...s.parts.values()].map((p) => p.voice)]) {
          refreshFaders(voice, { nodes: this.nodes, sync, settings, now, glidePath });
          for (const f of voice.filters ?? []) if (f.moves) this.player.tune?.(f, sync, Math.max(now, voice.start));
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
    const ids = [...new Set([s.voice, ...[...s.parts.values()].map((p) => p.voice)].flatMap((voice) => [...(voice.layers?.keys() ?? [])]))];
    return {
      total: ids.length,
      audible: ids.filter((id) => lineage + syncDb(id, this.nodes, sync, settings) > -60).length,
    };
  }

  // ── Guesses ────────────────────────────────────────────────────────────
  // Pieces that may come next, in order of likelihood: [{ segment, takes,
  // offset }] (offset in samples, where the piece would be entered). Their
  // opening is decoded after everything that plays; a new list under the same
  // owner ("next" or "hover") drops the old one's audio, an empty one all of it.
  prewarm(items = [], owner = "next") {
    const wanted = [];
    for (const item of items) {
      const segment = typeof item.segment === "object" ? item.segment : this.segments.get(item.segment);
      if (!segment) continue;
      let prepared;
      try {
        prepared = this.player.prepare(segment, item.takes ?? {});
      } catch {
        continue; // nothing to decode: a piece without audio
      }
      const at = toSeconds(num(item.offset));
      wanted.push({ key: idOf(segment) + "|" + JSON.stringify(item.takes ?? {}) + "|" + at, prepared, at, until: at + OPENING, ahead: true });
    }
    const key = wanted.map((w) => w.key).join("\n");
    if (this.claimed[owner] === key) return;
    // A player that prepares in its own time is claimed for once it has.
    if (wanted.some((w) => typeof w.prepared?.then === "function")) {
      this.claimed[owner] = key;
      Promise.all(wanted.map(async (w) => ({ ...w, prepared: await w.prepared }))).then(
        (ready) => this.claimed[owner] === key && this.player.claim?.(owner, ready, RANK[owner]),
        () => {},
      );
    } else this.stake(owner, wanted, key);
  }
  // Lets go of everything decoded: the guesses and what was playing.
  forget() {
    this.ahead = new Map();
    this.listed = [];
    for (const owner of Object.keys(RANK)) {
      delete this.claimed[owner];
      this.player.release?.(owner);
    }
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
    let owner,
      released = () => {};
    try {
      const { items, first, end } = renderSpan(voices),
        at = (t) => toSeconds(t - first);
      const ctx = new Context(2, Math.ceil(toSeconds(end) * rate) + 1, rate);
      // The renderer shares the player's store: audio decoded for playback
      // is not decoded again, and the rest is claimed for the render alone.
      const r = new Renderer(this.media, this.nodes, this.player?.audio);
      r.settings = this.player?.settings ?? {};
      r.filtering = !!this.player?.filtering;
      r.ctx = ctx;
      owner = "render" + token;
      released = () => r.release?.(owner);
      let running = timedGlides(initialSync ?? clone(), at);
      r.sync = running;
      const change = ({ at: t, sync }) => {
        running = sync = timedGlides(sync, at);
        if (typeof r.gameSync === "function") r.gameSync(sync, at(t));
        else r.sync = sync;
      };
      // Every piece the log plays is decoded whole before anything is placed.
      const prepared = new Map();
      const failed = (v, cause) =>
        Error("Could not render " + this.segmentName(v.segment) + " (" + v.segment + "): " + (cause?.message ?? cause), { cause });
      // A switch track's sub-tracks play as parts of their own (voiceParts).
      const partsOf = (v) =>
        voiceParts(v, this.switched(v.segment))
          .filter((p) => !p.track || this.audible(v.segment, p.track, p.take))
          .map((p) => ({ ...p, of: { ...v, takes: p.takes } }));
      for (const v of items) {
        const segment = this.segments.get(v.segment);
        if (!segment) throw Error("Missing recorded segment " + v.segment);
        for (const p of partsOf(v)) {
          const key = keyOf(p.of);
          if (prepared.has(key)) continue;
          try {
            prepared.set(key, await r.prepare(segment, p.takes ?? {}));
          } catch (cause) {
            throw failed(v, cause);
          }
        }
      }
      r.claim?.(owner, [...prepared.values()].map((p) => ({ prepared: p })), RANK.playing);
      for (const v of items) {
        try {
          for (const p of partsOf(v)) await r.complete?.(prepared.get(keyOf(p.of)));
        } catch (cause) {
          throw failed(v, cause);
        }
      }
      for (const step of renderSteps(items, syncChanges)) {
        if (step.change) {
          change(step.change);
          continue;
        }
        const v = step.voice,
          timed = (points) => points.map(([t, g, j]) => [at(t), g, j]);
        r.sync = voiceSync(v, running);
        for (const p of partsOf(v)) {
          const voice = p.tracks
            ? r.schedule(prepared.get(keyOf(p.of)), at(p.start), toSeconds(p.offset), 0, {}, p.tracks)
            : r.schedule(prepared.get(keyOf(p.of)), at(p.start), toSeconds(p.offset), 0, {});
          automate(voice.master.gain, timed(envelope(v)), 0);
          if (p.gain) automate(voice.volume.gain, timed(p.gain), 0);
        }
        r.sync = running;
      }
      const buffer = await ctx.startRendering();
      const left = buffer.getChannelData(0);
      const right = buffer.getChannelData(1);
      // Keeps one frame for the encoder when the whole mix is silent.
      const { start, stop } = trimSilence(left, right);
      return [left.slice(start, stop).buffer, right.slice(start, stop).buffer];
    } finally {
      released();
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
