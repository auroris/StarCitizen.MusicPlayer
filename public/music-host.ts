import type { PlaybackVoice } from "./music-session-voices.ts";
import type { Prepared, Voice, Takes } from "../types/player.d.ts";
import type { ParamPoint, GameSync, Nodes } from "../src/audio/wwise.ts";
import type { Media, Segment } from "../types/catalog.d.ts";
// Audio host for Music Logic: turns the emulator's schedule (voice records
// from MusicEngine.voices(), times in samples) into Web Audio through a
// Player. It never decides musical timing: audio that is late starts late,
// part-way in. Simulation time t lands on the audio clock at base + t / RATE.
//
//   new MusicHost({ player, nodes, segments, media, seed, onError, onNote })
//   sync(voices, simNow)   every UI tick, with the engine's full voice list
//   want(voices)           the voices about to come (a fork's, say): their
//                          audio is decoded with that of the voices listed
//   prewarm(items, owner)  a guess at what comes after: the opening of
//                          [{ segment, takes, offset }] is decoded once
//                          nothing playing waits for audio
//   render({ voices, syncChanges, initialSync, ... })  offline stereo mix
//
// Audio is decoded in pieces by the player's store (src/audio/recordings.ts)
// and kept only while claimed. The host claims in the order things are
// needed, whatever the audio is read from and however slowly: what its
// voices sound in the next seconds ("playing"), the other sub-tracks of
// their switch tracks for a few seconds from where they are ("standby": a
// switch can move at any moment, and its swap is due a moment later), then
// the guesses, an option
// the listener points at ("hover") and what the music would go on to by
// itself ("next"), and only then the remainder of what plays ("rest"). So a
// source that barely keeps up still has the next piece's opening before the
// music gets there. A claim replaced or let go takes its decoding and its
// audio with it.
//   busy                   "Rendering the log…" while any render() runs, else
//                          null (the latest render call clears it)
//
// One engine voice is one player voice, whatever it plays. A switch track
// changing sub-track while its piece sounds (the voice's swaps) is the
// player's to play, inside that voice (Player.schedule, Player.swap): the
// host converts the swaps to the audio clock and gives each once the audio it
// changes to can start, so the sub-track before plays on until then. That
// audio (Player.subTrack) is claimed for decoding with the rest of what
// plays, from where it comes in; a render decodes it whole beforehand. So
// that a swap finds its audio there already, every other sub-track a
// sounding piece's switch tracks could change to is kept decoded a few
// seconds ahead of the piece ("standby").
//
// The mix settings (state transitions, parameter defaults) are read from
// player.settings, the game sync in force from player.sync. A game sync's
// glides (parameters moving over time, MusicEngine.gameSync()) reach the
// player with their times on the audio clock, as Player.gameSync expects.
//
// A voice's Randomizer offsets (Player.schedule) are drawn from the session's
// seed (`seed`: a number, or a function giving the one in force) and the
// voice's identity (random()), not from the engine's state: the same voice of
// the same session gets the same offsets live, after a seek or an undo, from
// a reloaded log and in a render, and the engine's schedule is untouched.
import { Player, automate, refreshFaders } from "../src/audio/engine.ts";
import { LIVE, RANK } from "../src/audio/engine-ranks.ts";
import { MARGIN, toSeconds } from "./music-engine.ts";
import { keyed } from "./music-engine-catalog.ts";
import { silenceFrom } from "./music-engine-envelope.ts";
import { claimFrom, placement, renderSpan, renderSteps, swapStretches, timedSwap, trimSilence, voiceSync } from "./music-host-policy.ts";
import { hasAudio, switchTracks, takeOf } from "./music-logic.ts";
import { segmentName } from "./music-session-names.ts";
import { copySync as clone, timedGlides } from "./music-session-sync.ts";
import { ancestors, syncAt, syncDb } from "../src/audio/wwise.ts";

// The host's own horizon, not the engine's commit look-ahead nor how far
// ahead a voice's pieces are fed (engine-feed.ts: FEED_AHEAD): a voice is
// created once it is committed, which may be nearer its start than this.
const PLACE_AHEAD = 1, // a voice's audio graph is made at most this long before it sounds
  SOONEST = toSeconds(MARGIN), // how soon after now a late voice starts
  AFTER = 0.1, // a finished voice is ended this long after its stop
  OPENING = 10, // seconds of a guessed piece that are decoded
  NEAR = 20, // seconds of what plays that are decoded before any guess
  STANDBY = 10; // seconds of a switch track's other sub-tracks kept decoded from where its piece is
// The owners the host claims under and their ranks are in engine-ranks.ts,
// with every other claimant's: what plays ranks level with the Library's own
// track, and an export's audio decodes after all of live playback's.
const num = (x: unknown) => Number(x) || 0;
const keyOf = (v: Pick<PlaybackVoice, "segment" | "takes">) => v.segment + "|" + JSON.stringify(v.takes ?? {});

// A voice's envelope in samples, silent from its stop when that cuts the piece.
function envelope(v: PlaybackVoice) {
  return v.stopAt < v.endAt ? silenceFrom(v.points, v.stopAt) : v.points;
}

type Load = { done: boolean; failed: string | null; prepared: Prepared | null };
type Sounding = { voice: Voice; segment: number; stopAt: number; stamp: string; swaps: string };
type Claim = NonNullable<Parameters<Player["claim"]>[1]>[number];
type HostPlayer = Omit<Player, "prepare"> & {
  prepare(segment: Segment, takes: Takes): Prepared | Promise<Prepared>;
};
function isPending(p: Prepared | Promise<Prepared>): p is Promise<Prepared> {
  return "then" in p && typeof p.then === "function";
}
type Prewarm = { segment: Segment | number; takes?: Takes | null; offset?: number };

export class MusicHost {
  player!: HostPlayer;
  declare nodes: import("../src/audio/wwise.ts").Nodes;
  declare segments: Map<number, import("../types/catalog.d.ts").Segment>;
  declare media: import("../types/catalog.d.ts").Catalog["media"];
  seed!: number | (() => number);
  declare onError: (error: Error) => void;
  onNote!: (text: string) => void;
  declare base: number;
  loads!: Map<string, Load>;
  sounding!: Map<string, Sounding>;
  played!: Set<string>;
  broken!: Set<string>;
  noted!: Set<string>;
  busy!: string | null;
  declare renderToken: number;
  listed!: PlaybackVoice[];
  ahead!: Map<string, PlaybackVoice>;
  claimed!: Record<string, string>;

  constructor({ player, nodes = {}, segments = new Map(), media = {}, seed = 0, onError = (e: unknown) => console.error(e), onNote = () => {} }: { player?: HostPlayer; nodes?: Nodes; segments?: Map<number, Segment>; media?: Record<number, Media>; seed?: number | (() => number); onError?: (error: Error) => void; onNote?: (text: string) => void }) {
    Object.assign(this, { player, nodes, segments, media, seed, onError, onNote });
    this.base = 0;
    this.loads = new Map(); // segment|takes → { done, prepared, failed }
    this.sounding = new Map(); // voice id → { voice, segment, stopAt, stamp, swaps }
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
    const ctx = this.player.ctx;
    if (ctx && !("startRendering" in ctx)) await ctx.suspend?.();
  }
  async resume() {
    if (this.player.ctx) await this.player.ctx.resume?.();
    else await this.player.activate?.();
  }
  setBase(seconds: number) {
    this.base = num(seconds);
  }
  seconds(t: number) {
    return this.base + toSeconds(t);
  }
  // The source of voice `v`'s Randomizer draws (Player.schedule): one keyed
  // number per range, by the session's seed, the voice's id and piece (an id
  // the engine gives once, and again to the same voice when it re-derives
  // the music) and the range's key. Times are left out: a render counts them
  // from elsewhere.
  random(v: PlaybackVoice) {
    const seed = (typeof this.seed === "function" ? this.seed() : this.seed) >>> 0;
    return (key: string) => keyed(seed, "r|" + v.id + "|" + v.segment + "|" + key)();
  }

  // ── Loading ────────────────────────────────────────────────────────────
  want(voices: PlaybackVoice[]) {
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
  ready(v: PlaybackVoice) {
    if (!v) return false;
    if (v.silent) return true;
    const load = this.loads.get(keyOf(v));
    return !!load?.done && this.primed(load, v);
  }
  // Seconds into its piece that a voice is now, or starts.
  position(v: PlaybackVoice) {
    return toSeconds(v.offset) + Math.max(0, this.now() - this.seconds(v.start));
  }
  primed(load: Load, v: PlaybackVoice) {
    if (load.failed || !load.prepared) return true;
    const error = this.player.failure?.(load.prepared);
    if (error) {
      load.failed = String(error instanceof Error ? error.message : error);
      this.report(error, "load|" + keyOf(v), "Could not load the audio for " + this.segmentName(v.segment) + "; it plays silently");
      return true;
    }
    // Up to the voice's stop, as claim() claims it: what lies past is not decoded.
    return this.player.primed?.(load.prepared, this.position(v), claimFrom(v, 0).until) ?? true;
  }
  // The audio a switch track of voice `v` changes to: sub-track `take` of
  // `track`, as `player` prepares it from the voice's piece; null when that
  // sub-track has no audio (music-logic.ts: hasAudio).
  subTrack(v: PlaybackVoice, prepared: Prepared | null | undefined, track: number, take: number, player = this.player) {
    const t = this.segments.get(v.segment)?.tracks.find((x) => x.id === track);
    if (!t || !prepared || !hasAudio(t, take, this.media)) return null;
    return player.subTrack?.(prepared, track, take) ?? null;
  }
  // Seconds into its piece where a swap's stretch (swapStretches) is, or
  // starts: where its sub-track comes in, or where the voice is now.
  from(v: PlaybackVoice, from: number) {
    return Math.max(this.position(v), toSeconds(v.offset + from - v.start));
  }
  // The swaps a voice's player voice is given, on the audio clock: each once
  // the audio it changes to can start, there (a recording that cannot be read
  // is not waited for: it plays silently), and those after it on the same
  // track only with it. A stretch already over needs no audio.
  given(v: PlaybackVoice, prepared: Prepared | null | undefined) {
    const given = [],
      waiting = new Set();
    for (const { swap, from, until } of swapStretches(v)) {
      if (waiting.has(swap.track)) continue;
      const sub = this.seconds(until) > this.now() && this.subTrack(v, prepared, swap.track, swap.take);
      if (sub && !this.subPrimed(v, sub, from, until)) {
        waiting.add(swap.track);
        continue;
      }
      given.push(timedSwap(swap, (t: number) => this.seconds(t)));
    }
    return given;
  }
  // `until`: where the stretch ends (samples), as claim() claims it.
  subPrimed(v: PlaybackVoice, sub: Prepared, from: number, until = Infinity) {
    const error = this.player.failure?.(sub);
    if (error) {
      this.report(error, "load|" + keyOf(v) + "|" + sub.clips?.[0]?.path, "Could not load the audio for " + this.segmentName(v.segment) + "; it plays silently");
      return true;
    }
    return this.player.primed?.(sub, this.from(v, from), claimFrom({ ...v, stopAt: Math.min(v.stopAt, until) }, 0).until) ?? true;
  }
  // What is playing and about to: all it has still to sound, the voices
  // listed before those only asked for. The next NEAR seconds of each go
  // first; what lies beyond waits until the guesses have their openings.
  claim() {
    const items: (Claim & { at: number; until: number })[] = [],
      seen = new Set<string>();
    const add = (v: PlaybackVoice, at: number) => {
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
      // The sub-tracks a switch track changes to are audio of their own:
      // each from where it comes in until it is swapped out or the voice stops.
      const prepared = this.loads.get(keyOf(v))?.prepared;
      for (const { swap, from, until } of swapStretches(v)) {
        const sub = this.subTrack(v, prepared, swap.track, swap.take);
        if (!sub || this.seconds(until) <= this.now()) continue;
        const item = claimFrom({ ...v, stopAt: Math.min(v.stopAt, until) }, this.from(v, from)),
          key = keyOf(v) + "|" + swap.track + "=" + swap.take + "|" + item.at + "|" + item.until;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({ ...item, prepared: sub, ahead: true });
      }
    }
    for (const v of this.ahead.values()) if (!playing.has(v.id)) add(v, toSeconds(v.offset));
    const key = [...seen].join("\n");
    this.stake("playing", items.map((i) => ({ ...i, until: Math.min(i.until, i.at + NEAR) })), key);
    this.stake("rest", items.filter((i) => i.until > i.at + NEAR).map((i) => ({ ...i, at: i.at + NEAR })), key);
    const standby = this.standby();
    this.stake("standby", standby, standby.map((i) => i.key).join("|"));
  }
  // What a switch moving now would need: for each voice listed, every
  // sub-track of its switch tracks other than the one it plays, from where
  // the piece is (or starts) for the next STANDBY seconds. Sub-tracks without
  // audio have nothing to decode.
  standby() {
    const items = [];
    for (const v of this.listed) {
      const prepared = this.loads.get(keyOf(v))?.prepared,
        segment = this.segments.get(v.segment);
      if (!prepared) continue;
      for (const id of switchTracks(segment, this.nodes)) {
        const track = segment?.tracks.find((t) => t.id === id),
          playing = track && takeOf(track, v.takes ?? {});
        if (!track) continue;
        for (const take of new Set(track.clips.map((c) => c.trackID))) {
          const sub = take !== playing && this.subTrack(v, prepared, id, take);
          if (!sub) continue;
          const { at, until } = claimFrom(v, this.position(v)),
            end = Math.min(until, at + STANDBY);
          if (end > at) items.push({ at, until: end, prepared: sub, ahead: true, key: keyOf(v) + "|" + id + "=" + take + "|" + at + "|" + end });
        }
      }
    }
    return items;
  }
  // Claims `items` under `owner` unless that is what it holds already.
  stake(owner: string, items: Claim[], key: string) {
    if (this.claimed[owner] === key) return;
    this.claimed[owner] = key;
    this.player.claim?.(owner, items, RANK[owner as keyof typeof RANK]);
  }
  load(v: PlaybackVoice) {
    const key = keyOf(v),
      hit = this.loads.get(key);
    if (hit) {
      this.loads.delete(key);
      this.loads.set(key, hit);
      return hit;
    }
    const l: Load = { done: false, prepared: null, failed: null };
    this.loads.set(key, l);
    const fail = (e: unknown) => {
      l.done = true;
      l.failed = String(e instanceof Error ? e.message : String(e));
      this.report(e, "load|" + key, "Could not load the audio for " + this.segmentName(v.segment) + "; it plays silently");
    };
    try {
      const segment = this.segments.get(v.segment);
      if (!segment) throw Error("Missing segment " + v.segment);
      const r = this.player.prepare(segment, v.takes ?? {});
      if (isPending(r))
        r.then(p => {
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
  sync(voices: PlaybackVoice[], simNow: number) {
    const listed = new Map<string, PlaybackVoice>(),
      keys = new Set<string>();
    for (const v of voices ?? []) {
      if (!v) continue;
      listed.set(v.id, v);
      try {
        this.place(v, keys);
      } catch (e) {
        this.broken.add(v.id);
        this.report(e, "voice|" + v.id, "Could not play " + this.segmentName(v.segment) + ": " + (e instanceof Error ? e.message : String(e)));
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
  place(v: PlaybackVoice, keys: Set<string>) {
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
      // Swaps come, and those not yet heard may go.
      if (v.swaps || s.swaps !== "[]") {
        const swaps = this.given(v, load.prepared),
          key = JSON.stringify(swaps);
        if (key !== s.swaps) {
          s.swaps = key;
          this.player.swap(s.voice, swaps);
        }
      }
      return;
    }
    if (!load.prepared || !v.committed || v.held || v.planned || !load.done || load.failed) return;
    if (this.played.has(v.id) || this.broken.has(v.id)) return;
    if (!this.primed(load, v) || load.failed) return;
    // The engine already starts new material MARGIN after it decides, so
    // only a start the clock has passed is moved.
    const at = placement({
      now: this.now(),
      start: this.seconds(v.start),
      stop: this.seconds(v.stopAt),
      offset: toSeconds(v.offset),
      ahead: PLACE_AHEAD,
      soonest: SOONEST,
    });
    if (!at) return;
    const { start, offset } = at;
    this.played.add(v.id);
    const swaps = v.swaps ? this.given(v, load.prepared) : [];
    const voice = this.player.schedule(load.prepared, start, offset, 0, {}, v.swaps ? swaps : undefined, this.random(v));
    this.sounding.set(v.id, {
      voice,
      segment: v.segment,
      stopAt: v.stopAt,
      stamp: JSON.stringify([v.points, v.stopAt, v.endAt]),
      swaps: JSON.stringify(swaps),
    });
    automate(voice.master.gain, this.timed(envelope(v)), start);
  }
  end(voice: Voice) {
    try {
      this.player.end(voice);
    } catch (e) {
      this.onError?.(e instanceof Error ? e : Error(String(e)));
    }
  }
  timed(points: ParamPoint[]) {
    return points.map(([t, g, j]): ParamPoint => [this.seconds(t), g, j]);
  }
  release(id: string) {
    const s = this.sounding.get(id);
    this.sounding.delete(id);
    if (s) this.end(s.voice);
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
  gameSync(sync: GameSync, { immediate = false } = {}) {
    try {
      sync = timedGlides(sync, (t: number) => this.seconds(t));
      if (!immediate) return void this.player.gameSync(sync);
      this.player.sync = sync;
      const now = this.now(),
        settings = this.player.settings,
        glidePath = (id: number, s: GameSync, t: number) => this.player.glidePath?.(id, s, t);
      for (const { voice } of this.sounding.values()) {
        refreshFaders(voice, { nodes: this.nodes, sync, settings, now, glidePath });
        for (const f of voice.filters ?? []) if (f.moves) this.player.tune?.(f, sync, Math.max(now, voice.start));
      }
    } catch (e) {
      this.report(e, null, "Something went wrong: " + (e instanceof Error ? e.message : String(e)));
    }
  }
  layers(voiceId: string) {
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

  // ── Guesses ────────────────────────────────────────────────────────────
  // Pieces that may come next, in order of likelihood: [{ segment, takes,
  // offset }] (offset in samples, where the piece would be entered). Their
  // opening is decoded after everything that plays; a new list under the same
  // owner ("next" or "hover") drops the old one's audio, an empty one all of it.
  prewarm(items: Prewarm[] = [], owner = "next") {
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
      wanted.push({ key: segment.id + "|" + JSON.stringify(item.takes ?? {}) + "|" + at, prepared, at, until: at + OPENING, ahead: true });
    }
    const key = wanted.map((w) => w.key).join("\n");
    if (this.claimed[owner] === key) return;
    // A player that prepares in its own time is claimed for once it has.
    if (wanted.every((w): w is typeof w & { prepared: Prepared } => !isPending(w.prepared))) {
      this.stake(owner, wanted, key);
    } else {
      this.claimed[owner] = key;
      Promise.all(wanted.map(async (w) => ({ ...w, prepared: await w.prepared }))).then(
        (ready) => this.claimed[owner] === key && this.player.claim?.(owner, ready, RANK[owner as keyof typeof RANK]),
        () => {},
      );
    }
  }
  // Lets go of everything decoded: the guesses and what was playing.
  forget() {
    this.ahead = new Map();
    this.listed = [];
    for (const owner of LIVE) {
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
  }: { voices?: PlaybackVoice[]; syncChanges?: { at: number; sync: GameSync }[]; initialSync?: GameSync; Context?: typeof OfflineAudioContext; Renderer?: typeof Player; rate?: number } = {}) {
    const token = ++this.renderToken;
    this.busy = "Rendering the log…";
    let released = () => {};
    try {
      const { items, first, end } = renderSpan(voices),
        at = (t: number) => toSeconds(t - first);
      const ctx = new Context(2, Math.ceil(toSeconds(end) * rate) + 1, rate);
      // The renderer shares the player's store: audio decoded for playback
      // is not decoded again, and the rest is claimed for the render alone.
      // Its claim has an owner of its own: another render, or what plays,
      // letting go of theirs leaves it be.
      const owner = "render" + token;
      const r = new Renderer(this.media, this.nodes, this.player?.audio, owner);
      if (this.player?.settings) r.settings = this.player.settings;
      r.ctx = ctx;
      released = () => r.release?.(owner);
      let running = timedGlides(initialSync ?? clone(), at);
      r.sync = running;
      const change = ({ at: t, sync }: { at: number; sync: GameSync }) => {
        running = sync = timedGlides(sync, at);
        if (typeof r.gameSync === "function") r.gameSync(sync, at(t));
        else r.sync = sync;
      };
      // Every piece the log plays is decoded whole before anything is placed,
      // with the sub-tracks its switch tracks change to (Player.subTrack).
      const prepared = new Map<string, Prepared>(),
        subs = new Map<PlaybackVoice, Prepared[]>(); // voice → the sub-tracks it changes to
      const failed = (v: PlaybackVoice, cause: unknown) =>
        Error("Could not render " + this.segmentName(v.segment) + " (" + v.segment + "): " + (cause instanceof Error ? cause.message : String(cause)), { cause });
      for (const v of items) {
        const segment = this.segments.get(v.segment);
        if (!segment) throw Error("Missing recorded segment " + v.segment);
        const key = keyOf(v);
        if (!prepared.has(key))
          try {
            prepared.set(key, await r.prepare(segment, v.takes ?? {}));
          } catch (cause) {
            throw failed(v, cause);
          }
        const own = swapStretches(v).map(({ swap }) => this.subTrack(v, prepared.get(key), swap.track, swap.take, r));
        subs.set(v, [...new Set(own.filter(sub => sub != null))]);
      }
      r.claim?.(owner, [...new Set([...prepared.values(), ...[...subs.values()].flat()])].map((p) => ({ prepared: p })), RANK.rendering);
      for (const v of items) {
        try {
          for (const p of [prepared.get(keyOf(v))!, ...subs.get(v)!]) await r.complete?.(p);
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
          timed = (points: ParamPoint[]) => points.map(([t, g, j]): ParamPoint => [at(t), g, j]);
        r.sync = voiceSync(v, running);
        // Exports play what live playback does: the same voice, the same
        // swaps, the same Randomizer draws.
        const swaps = v.swaps?.map(swap => timedSwap(swap, at));
        const voice = r.schedule(prepared.get(keyOf(v))!, at(v.start), toSeconds(v.offset), 0, {}, swaps, this.random(v));
        automate(voice.master.gain, timed(envelope(v)), 0);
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
  report(error: unknown, once: string|null, text: string) {
    if (once != null) {
      if (this.noted.has(once)) return;
      this.noted.add(once);
    }
    try {
      this.onNote?.(text);
    } catch {}
    try {
      this.onError?.(error instanceof Error ? error : Error(String(error)));
    } catch {}
  }
  segmentName(id: number) {
    return segmentName(this.nodes, this.segments, id);
  }
}
