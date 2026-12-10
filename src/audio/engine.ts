import type { PlayableSegment, Voice, LoopVoice, Prepared, PreparedClip, Mix, Takes, Layer, Feed, ClipWindow, Automation, Modulation } from "../../types/player.d.ts";
import type { Swap } from "./engine-policy.ts";
import type { GameSync, ParamPoint } from "./wwise.ts";
import type { Catalog, SegmentTrack, GameSyncSettings } from "../../types/catalog.d.ts";
// The Web Audio player of the Library and of Music Logic. prepare() lists
// what a piece plays for chosen sub-tracks (its clips and their recordings);
// schedule() makes a voice of it: one audio graph from a start time, where
//   clip → its envelopes → its filters → [sub-track gain] → the track's layer
//   (manual level, then its insert effects, then the track's game-sync
//   faders) → the objects above it (their faders) → volume → master → output.
// A switch track's sub-tracks play in turn inside the one voice: each has a
// gain of its own into the track's layer, which follows the fades of the
// swaps the voice is given (schedule(…, swaps), then swap(voice, swaps) as
// they change). Its audio is subTrack(prepared, track, take), a piece of its
// own for claim(), primed() and complete(). A track that is no switch track
// feeds its layer directly; the Library's voices have no swaps.
//
// The Player coordinates; the parts live alongside it: switch-track
// stretches (engine-stretches.ts), feeding pieces to a voice
// (engine-feed.ts), fader, filter and effect automation
// (engine-automation.ts), the insert effects' nodes (engine-effects.ts),
// clip timing, levels and meters (engine-levels.ts), the decisions as plain
// functions (engine-policy.ts) and who claims audio at what rank
// (engine-ranks.ts).
import { Fader, amplitude, ancestors, effectSlots, envelope, filterUse, groupDb, hasGameSync, mixedSync, offsetSum, parameterDb, randomOffsets, syncAt, syncDb, writePoints } from "./wwise.ts";
import { cues, switchTracks, takeOf } from "../music-logic/model.ts";
import { RATE } from "../music-logic/engine/catalog.ts";
import { PIECE, Recordings } from "./recordings.ts";
import { authoredDb, clipNeed, clipRun, clipWindow, glidePoints, layerGain, stretchWindow, syncMoves } from "./engine-policy.ts";
import { FILTERS, automate, cutoffSweep, effectSweep, moveFaders, refreshFaders } from "./engine-automation.ts";
import { effectChain } from "./engine-effects.ts";
import { feedEach, feedVoice, moment, offline, stopSources } from "./engine-feed.ts";
import { analyser, clipParts, inheritedDb, peak, previewLayerDb, timing, voiceLayerDb } from "./engine-levels.ts";
import { RANK } from "./engine-ranks.ts";
import { restretch, takeKey } from "./engine-stretches.ts";

export { authoredDb, automate, clipWindow, glidePoints, layerGain, peak, refreshFaders, syncMoves, timing };

const PRIME = 2, // a voice starts once what sounds in its first seconds is decoded
  STOP_GUARD = 1e-6, // seconds: primed() ends this short of a stop, under a frame, so that rounding never asks for a piece past the claim's
  OPENING = PIECE / RATE; // seconds of a track decoded before it is played

// A context that plays, at the recordings' rate where the browser allows.
function liveContext() {
  try {
    return new AudioContext({ sampleRate: RATE });
  } catch {
    return new AudioContext();
  }
}
// The Player's audio comes from a Recordings store (src/audio/recordings.ts),
// in pieces: it claims what it is to play and the store decodes that, the
// part heard first before the rest. Players may share a store; `owner` names
// this one's own claim (the track cued or playing), which no other player on
// the store may use (engine-ranks.ts). A voice whose audio cannot be fed is
// reported through onError, once.
// Voices play through the low-pass and high-pass filters the game's data
// gives their tracks (see filter()) and the insert effects they inherit
// (see effects()), in the Library as in Music Logic and the offline renders.
export class Player {
  media: Catalog['media'];
  nodes: Catalog['objects'];
  audio: Recordings;
  owner: string;
  ctx!: AudioContext | OfflineAudioContext;
  output?: GainNode;
  stereo?: ReturnType<typeof analyser>[];
  current?: Voice | null;
  loopVoice?: LoopVoice | null;
  last?: { key: string; prepared: Prepared };
  unwatch?: (() => void) | null;
  sync: GameSync;
  settings: GameSyncSettings;
  onError: (error: Error) => void;
  // Called when the segment playing (`current`) reaches its end on its own.
  onEnded?: (voice: Voice) => void;
  generation: number;
  voices: Set<Voice | LoopVoice>;
  faulted: WeakSet<Voice | LoopVoice>;

  constructor(media: Catalog['media'], nodes: Catalog['objects'] = {}, audio = new Recordings(), owner = "library") {
    this.nodes = nodes;
    this.media = media;
    this.audio = audio;
    this.owner = owner;
    this.onError = (e) => console.error(e);
    this.faulted = new WeakSet(); // voices whose feeding failed, reported
    this.generation = 0;
    this.voices = new Set();
    // The game-driven part of the mix: catalog defaults and transition times,
    // and the state and game parameter values currently in force.
    this.settings = { names: {}, parameters: {}, switchGroups: {}, stateGroups: {} };
    this.sync = { groups: {}, parameters: {} };
  }
  async activate() {
    // At the recordings' own rate, pieces played one after another meet on
    // exact frames.
    this.ctx ??= liveContext();
    await this.ctx.resume();
  }
  stop(keepCue = false) {
    this.generation++;
    for (const v of this.voices) this.end(v);
    this.current = null;
    this.loopVoice = null;
    if (!keepCue) this.uncue();
    this.audio.poke(); // whoever waits for audio sees it is no longer wanted
  }
  end(v: Voice | LoopVoice) {
    stopSources(v.sources);
    for (const m of ('modulation' in v ? v.modulation.values() : [])) stopSources(m.sources);
    v.master.disconnect();
    this.voices.delete(v);
    if (!this.voices.size) {
      this.unwatch?.();
      this.unwatch = null;
    }
  }

  // ── Audio in pieces ────────────────────────────────────────────────────
  // What a piece plays for the given takes: its clips, each with the stream
  // of its recording. Decodes nothing; see claim().
  prepare(segment: PlayableSegment, variants: Takes = {}) {
    const clips = segment.tracks.flatMap((t) => this.clipsOf(t, takeOf(t, variants)));
    if (!clips.length) throw Error("This selection has no resolved audio.");
    return { segment, takes: variants, clips };
  }
  // The clips one sub-track of a track plays (music-logic.ts: takeClips),
  // each with its timing, its automation and the stream of its recording
  // (folded to stereo by its channel mask: recordings.ts).
  clipsOf(track: SegmentTrack, take: number) {
    return clipParts(track, take, this.nodes, this.media, (path, clip) => {
      const m = this.media[clip.sourceID];
      return this.audio.stream(path, m?.sampleRate, m?.channelLayout);
    });
  }
  // One sub-track of a piece's track as a piece of its own, { segment,
  // clips }, for claim(), primed(), failure() and complete(): the audio a
  // switch track changes to. The same object each time for a prepared
  // piece; null when the sub-track has no audio.
  subTrack(prepared: Prepared, trackId: number, take: number) {
    const memo = (prepared.subTracks ??= new Map()),
      key = trackId + "|" + take;
    if (!memo.has(key)) {
      const track = prepared.segment.tracks.find((t) => t.id === trackId);
      const clips = !track
        ? []
        : takeOf(track, prepared.takes) === take
          ? prepared.clips.filter((c) => c.track === trackId)
          : this.clipsOf(track, take);
      memo.set(key, clips.length ? { segment: prepared.segment, clips } : null);
    }
    return memo.get(key);
  }
  // A recording's length in seconds: its own once known, till then the
  // length its clip was authored against.
  lengthOf(c: PreparedClip) {
    return c.stream.seconds ?? (c.source > 0 ? c.source : Infinity);
  }
  // Has the store decode, under `owner`, what `items` need and drop what
  // that owner claimed before: [{ prepared, at, until, ahead }]. All of a
  // piece's audio by default, what sounds at `at` seconds first; with
  // `ahead`, only what sounds from `at` (up to `until`). Lower ranks first.
  claim(owner: string, items: { prepared: Prepared; at?: number; until?: number; ahead?: boolean }[] = [], rank = 0) {
    const wants = [];
    for (const { prepared, at = 0, until, ahead = false } of items)
      for (const c of prepared.clips ?? []) {
        const need = clipNeed(c, this.lengthOf(c), prepared.segment.durationMs / 1000, at, until, ahead);
        if (need) wants.push({ stream: c.stream, ...need });
      }
    this.audio.claim(owner, wants, rank);
  }
  release(owner: string) {
    this.audio.release(owner);
  }
  // True once what a piece sounds in the first seconds from `at` is decoded
  // (a recording that failed stays silent and is not waited for): every
  // piece those seconds reach, not only the first, or the next would join
  // late. A repeating clip needs its recording round once at most; what lies
  // past a recording's end is not waited for. Nor is anything past `until`
  // seconds into the piece, where the voice stops: a claim made `ahead` ends
  // there (claim()), so a piece beyond it may never be decoded, and a voice
  // with less than those first seconds left would wait for good.
  primed(prepared: Prepared, at = 0, until = Infinity) {
    // Just short of the end: the claim rounds the same end up to a frame.
    const seconds = Math.min(prepared.segment.durationMs / 1000, until) - STOP_GUARD;
    for (const c of prepared.clips ?? []) {
      const stream = c.stream;
      if (stream.failed) continue;
      const w = clipWindow(c, at, this.lengthOf(c), Math.min(seconds, at + PRIME)),
        r = stream.rate,
        round = w.repeats ? Math.max(1, Math.round(w.span * r)) : Infinity;
      for (let cursor = 0, run; cursor < round && (run = clipRun(w, r, cursor)); cursor += run.frames) {
        if (stream.total != null && run.from >= stream.total) break;
        if (!stream.find(run.from)) return false;
        const last = Math.min(run.from + run.frames, stream.total ?? Infinity) - 1;
        for (let i = stream.index(run.from) + 1; i <= stream.index(last); i++) if (!stream.pieces.has(i)) return false;
      }
    }
    return true;
  }
  // The error of the first of a piece's recordings that could not be read.
  failure(prepared: Prepared) {
    return (prepared.clips ?? []).find((c) => c.stream.failed)?.stream.failed ?? null;
  }
  // Resolves once all of a piece's audio is decoded (something must claim it).
  complete(prepared: Prepared) {
    const seconds = prepared.segment.durationMs / 1000;
    return this.audio.until(() => {
      const error = this.failure(prepared);
      if (error) throw error;
      return prepared.clips.every((c) => {
        const need = clipNeed(c, this.lengthOf(c), seconds);
        return !need || c.stream.covers(need.from, need.to);
      });
    });
  }
  // The track about to be played: its opening is decoded so that Play starts
  // at once, the rest when it is played. Replaces what was cued before.
  cue(segment: PlayableSegment, variants: Takes = {}, at = 0, all = false) {
    const key = JSON.stringify([segment.id, variants]);
    const prepared = this.last?.key === key ? this.last.prepared : this.prepare(segment, variants);
    this.last = { key, prepared };
    this.claim(this.owner, [all ? { prepared, at } : { prepared, at, until: at + OPENING, ahead: true }], RANK.library);
    return prepared;
  }
  uncue() {
    this.release(this.owner);
  }
  outputBus() {
    const ctx = this.ctx;
    if (!this.output) {
      this.output = ctx.createGain();
      this.output.channelCount = 2;
      this.output.channelCountMode = "explicit";
      this.output.connect(ctx.destination);
      if (this.owner === "library" && typeof AudioContext !== "undefined" && ctx instanceof AudioContext) {
        const splitter = ctx.createChannelSplitter(2);
        this.output.connect(splitter);
        this.stereo = [analyser(ctx), analyser(ctx)];
        this.stereo.forEach((m, i) => splitter.connect(m.node, i));
      }
    }
    return this.output;
  }
  // A voice: the audio graph of a piece played from `start` (context
  // seconds), `offset` seconds in. Each track is a layer (see layer()); its
  // clips play through their envelopes and filters into it. A switch track's
  // sub-tracks play in turn, each through a gain of its own into the track's
  // one layer: `swaps` [{ track, take, out, in }] (times in context seconds,
  // in order; see swap()) say when it changes sub-track, and how the two fade.
  // `random(key)` draws the voice's Randomizer offsets (wwise.ts:
  // randomOffsets), once, here: they hold for the voice's life, through
  // every change of game sync. One draw per voice, for each track and each
  // object above them with a range, is an assumption: the documentation says
  // an object draws "when played", not what counts as a music track playing.
  // Music Logic passes a source keyed by the voice (MusicHost.random); the
  // Library's plays draw afresh.
  schedule(prepared: Prepared, start: number, offset = 0, fade = 0, mix: Mix = {}, swaps: Swap[] = [], random: (key: string) => number = Math.random) {
    const { segment, clips } = prepared,
      ctx = this.ctx,
      master = ctx.createGain();
    const volume = ctx.createGain();
    const above = ancestors(segment.id, this.nodes),
      offsets = randomOffsets([...(segment.tracks ?? []).map((t) => t.id), ...above], this.nodes, random);
    const v: Voice = {
      systemBus: ctx.createGain(),
      id: segment.id,
      segment,
      start,
      offset,
      master,
      prepared,
      volume,
      faders: new Map(),
      stateFaders: new Map(),
      // The objects above the tracks: their authored volume and their
      // draws; each track's own draw is layerGain()'s to add.
      inherited: inheritedDb(segment.id, this.nodes) + offsetSum(offsets, above, "volume"),
      offsets,
      mix,
      meters: new Map(),
      clipGains: new Map(),
      // What the game sync retunes: the clips' filters and the effects'
      // parameters (see tune()).
      filters: [],
      // The effects' modulation ("object|slot" → { sources, ... }), shared by
      // the voice's tracks that play through the same effect.
      modulation: new Map(),
      sources: [],
      feeds: [],
      layers: new Map(),
      end: start + segment.durationMs / 1000 - offset,
      // Switch tracks: their ids, a gain per sub-track ("track|take" → {
      // node, stamp }) and the stretches each sub-track plays (restretch()).
      switched: new Set(switchTracks(segment, this.nodes)),
      takeGains: new Map(),
      stretches: new Map(),
      swaps: [],
    };
    ancestors(segment.id, this.nodes)
      .reduce<AudioNode>((node, id) => this.follow(v, id, node, start), v.systemBus)
      .connect(volume)
      .connect(master)
      .connect(this.outputBus());
    volume.gain.value = amplitude(mix.master ?? 0);
    writePoints(master.gain, [[start, fade ? 0 : 1, true], ...(fade ? [[start + fade, 1, false] as ParamPoint] : [])]);
    for (const c of clips) {
      if (c.stream.failed || v.switched.has(c.track)) continue;
      const w = clipWindow(c, offset, this.lengthOf(c), segment.durationMs / 1000);
      if (w.len > 0) this.addClip(v, c, w, this.layer(v, c.track, start).input);
    }
    if (v.switched.size) this.restretch(v, swaps, start);
    this.voices.add(v);
    this.feed(v);
    if (!offline(ctx)) this.watch();
    return v;
  }
  // Objects with states or game parameter curves get a gain of their own
  // that gameSync() moves during playback, set for the sync in force at
  // `at`: `node` connects through it; returns the last node.
  follow(v: Voice, id: number, node: AudioNode, at: number) {
    if (!hasGameSync(id, this.nodes)) return node;
    const ctx = this.ctx,
      mixed = mixedSync(id, this.nodes);
    if (mixed) {
      const state = ctx.createGain();
      v.stateFaders.set(id, new Fader(state.gain, amplitude(groupDb(id, this.nodes, this.sync))));
      node = node.connect(state);
    }
    const db = mixed ? parameterDb : syncDb;
    const gain = ctx.createGain();
    const fader = new Fader(gain.gain, amplitude(db(id, this.nodes, syncAt(this.sync, at), this.settings)));
    // A voice starting while a game parameter glides joins the glide.
    const path = this.glidePath(id, this.sync, at);
    if (path) fader.follow(path, at);
    v.faders.set(id, fader);
    return node.connect(gain);
  }
  // A track's layer in a voice, made when it first has a clip to play: its
  // input (the manual level, see mixLayer()) feeds its effects, if any, and
  // then its game-sync faders, then the objects above it.
  layer(v: Voice, track: number, at: number) {
    if (!v.layers.has(track)) {
      const ctx = this.ctx,
        input = ctx.createGain(),
        automatic = ctx.createGain(),
        effects = this.effects(v, track);
      if (effects) input.connect(effects.input);
      const heard = this.follow(v, track, automatic, at);
      heard.connect(v.systemBus);
      if (this.stereo) {
        const meter = analyser(ctx);
        heard.connect(meter.node);
        v.meters.set(track, meter);
      }
      // `out` is what mixLayer() routes: the effects' output, or the input.
      const layer = { input, out: effects?.output ?? input, automatic, overridden: undefined };
      v.layers.set(track, layer);
      this.mixLayer(v, track, layer, v.mix);
    }
    return v.layers.get(track)!;
  }
  // Clip `c` in voice `v` over its window `w` (clipWindow): its envelopes
  // shape one chain, then its filters, into `out`; each piece of its audio
  // plays through (feed()). Returns its feed.
  addClip(v: Voice, c: PreparedClip, w: ClipWindow, out: AudioNode) {
    const ctx = this.ctx,
      { at, skip, len } = w,
      when = v.start + at,
      gains = [];
    const nodes: AudioNode[] = [];
    let head = null,
      tail = null;
    for (const automation of c.envelopes) {
      const steps = envelope(automation, skip + (c.envelopeSkip ?? 0));
      if (!steps.length) continue;
      const shaped = ctx.createGain();
      nodes.push(shaped);
      writePoints(shaped.gain, steps.map(([at, gain, jump]) => [when + at, gain, jump]));
      gains.push(shaped.gain);
      if (tail) tail.connect(shaped);
      else head = shaped;
      tail = shaped;
    }
    if (!v.clipGains.has(c.track)) v.clipGains.set(c.track, []);
    const shown = { start: when, end: when + len, gains };
    v.clipGains.get(c.track)!.push(shown);
    const before = v.filters.length,
      into = this.filter(v, c, when, skip + (c.envelopeSkip ?? 0), out, nodes);
    tail?.connect(into);
    const f: Feed = { stream: c.stream, clip: c, w, when, cursor: 0, nodes, into: head ?? into, sources: [], filters: v.filters.slice(before), shown };
    v.feeds.push(f);
    return f;
  }
  // Gives a sounding voice its switch tracks' swaps anew (as schedule() takes
  // them): a swap added later, or one not yet heard taken back or replaced.
  // What already plays goes on; from now, each sub-track follows its fades.
  swap(v: Voice, swaps: Swap[] = []) {
    this.restretch(v, swaps, Math.max(this.ctx.currentTime ?? 0, v.start));
    this.feed(v);
  }
  // Each switch track plays its sub-tracks in stretches (engine-stretches.ts):
  // a stretch already playing keeps its audio nodes, and only its end moves;
  // one no longer wanted stops; a new one gets its clips, through the gain
  // of its sub-track, which follows the fades of all its stretches from `now`.
  restretch(v: Voice, swaps: Swap[], now: number) {
    restretch(v, swaps, now, {
      window: (c, s) => this.stretch(v, c, s),
      clips: (track, take) => this.subTrack(v.prepared, track, take)?.clips ?? [],
      add: (c, w, s) => this.addClip(v, c, w, this.takeGain(v, s.track, s.take, now)),
      drop: (f: Feed) => this.drop(v, f),
      cut: (f, frames) => stopSources(f.sources, this.moment(f, frames)),
      automate,
    });
  }
  // Where clip `c` plays in a stretch { from, until } of voice `v`.
  stretch(v: Voice, c: PreparedClip, { from, until = Infinity }: { from: number; until?: number }) {
    return stretchWindow(c, v.offset, this.lengthOf(c), v.segment.durationMs / 1000, from - v.start, until - v.start);
  }
  // The gain one sub-track of a switch track plays through, into its layer.
  takeGain(v: Voice, track: number, take: number, at: number) {
    const key = takeKey(track, take);
    if (!v.takeGains.has(key)) {
      const node = this.ctx.createGain();
      node.connect(this.layer(v, track, at).input);
      v.takeGains.set(key, { node, stamp: "[]" });
    }
    return v.takeGains.get(key)!.node;
  }
  // Takes a clip's feed out of a voice: its audio nodes stop, its filters
  // no longer follow the game sync.
  drop(v: Voice, f: Feed) {
    stopSources(f.sources);
    for (const s of f.sources) {
      const i = v.sources.indexOf(s);
      if (i >= 0) v.sources.splice(i, 1);
    }
    for (const node of f.nodes ?? []) node.disconnect();
    f.sources = [];
    v.feeds = v.feeds.filter((x) => x !== f);
    v.filters = v.filters.filter((x) => !f.filters.includes(x));
    const shown = v.clipGains.get(f.clip.track);
    if (shown) v.clipGains.set(f.clip.track, shown.filter((x) => x !== f.shown));
  }
  // The low-pass and high-pass filters a clip plays through: what its track
  // and the objects above it are set to, with
  // the offsets of the game's states and parameters, of the voice's
  // Randomizer draws and of the clip's own automation. Returns the node the
  // clip feeds: the first filter, or `out` when it has none.
  filter(v: Voice, c: PreparedClip, when: number, skip: number, out: AudioNode, nodes: AudioNode[] = []) {
    const chain = [c.track, ...ancestors(v.segment.id, this.nodes)];
    let first = out;
    for (const [name, type] of [...FILTERS].reverse()) {
      const uses = chain.map((id) => filterUse(id, this.nodes, name)),
        automation = c.sweeps?.[name];
      if (!automation && !uses.some((u) => u.set || u.moves || u.random)) continue;
      const node = this.ctx.createBiquadFilter();
      nodes.push(node);
      node.type = type;
      // Flat to the cutoff (Butterworth): Web Audio takes these two types' Q in dB.
      node.Q.value = 20 * Math.log10(Math.SQRT1_2);
      node.connect(first);
      first = node;
      const f = { name, param: node.frequency, chain, automation, when, skip, offset: offsetSum(v.offsets, chain, name), moves: uses.some((u) => u.moves) };
      v.filters.push(f);
      this.tune(f, this.sync, v.start);
    }
    return first;
  }
  // Sets a filter's cutoff, or an effect's parameter, from `from` on: where
  // it stands, and along the clip's automation and the game parameters
  // still gliding.
  tune(f: Automation, sync: GameSync, from: number) {
    writePoints(f.param, 'effect' in f ? effectSweep(f.effect, sync, from, this.settings) : cutoffSweep(f, sync, from, this.nodes, this.settings), from);
  }
  // The insert effects track `track` plays through in voice `v` (wwise.ts
  // effectSlots, engine-effects.ts), as one chain of nodes of its own, or
  // null when it has none the player plays: a track with no effects gets no
  // nodes. Their modulation is the voice's, shared by its tracks under the
  // same effect, and stopped with it (end()); the parameters the game sync
  // moves are tuned with the filters.
  effects(v: Voice, track: number) {
    const slots = effectSlots(track, this.nodes, [track, ...ancestors(v.segment.id, this.nodes)]);
    if (!slots.length) return null;
    const shared = (key: string, make: () => Modulation) => {
      if (!v.modulation.has(key)) v.modulation.set(key, make());
      return v.modulation.get(key)!;
    };
    const chain = effectChain(this.ctx, slots.map((s) => ({ key: s.owner + "|" + s.slot, fx: this.nodes[s.id] })), { shared, start: v.start, end: v.end });
    for (const effect of chain?.params ?? []) {
      const f = { param: effect.param, effect, moves: true };
      v.filters.push(f);
      this.tune(f, this.sync, v.start);
    }
    return chain;
  }
  // Gives a voice's clips the audio nodes for the pieces decoded so far that
  // sound soon (engine-feed.ts).
  feed(v: Voice | LoopVoice) {
    feedVoice(v, this.ctx);
  }
  // The context time at which `cursor` frames into feed `f`'s window sound.
  moment(f: Feed, cursor: number) {
    return moment(f, cursor, this.ctx.sampleRate);
  }
  // Feeds every voice; one whose feeding fails is reported once and the
  // others play on.
  feedAll() {
    feedEach(this.voices, (v) => this.feed(v), (e, v) => this.onError?.(Error("Could not play the audio of " + ('id' in v ? v.id : 'a voice') + ": " + (e instanceof Error ? e.message : String(e)), { cause: e })), this.faulted);
  }
  // While anything plays: new pieces reach it as they are decoded, and those
  // further on as their time comes, also in a page that is not shown.
  watch() {
    if (this.unwatch) return;
    const off = this.audio.listen(() => this.feedAll()),
      timer = setInterval(() => this.feedAll(), 1000);
    timer.unref?.();
    this.unwatch = () => {
      off();
      clearInterval(timer);
    };
  }
  async play(segment: PlayableSegment, variants: Takes = {}, offset = 0, mix: Mix = {}) {
    this.stop(true);
    const gen = this.generation,
      current = () => gen === this.generation;
    const prepared = this.cue(segment, variants, offset, true);
    try {
      await this.activate();
      await this.audio.until(() => {
        if (!current()) return true;
        const error = this.failure(prepared);
        if (error) throw error;
        return this.primed(prepared, offset);
      });
      if (current())
        this.current = this.schedule(
          prepared,
          this.ctx.currentTime + 0.04,
          offset,
          0,
          mix,
        );
    } catch (error) {
      if (gen === this.generation) this.uncue();
      throw error;
    }
  }
  async loop(id: number, mix: Mix = {}) {
    this.stop();
    const gen = this.generation,
      media = this.media[id];
    if (!media?.audio || !media.loopingInfo || !(media.sampleRate > 0))
      throw Error("Looping metadata is unavailable for this recording.");
    const loopStart = media.loopingInfo.start / media.sampleRate,
      loopEnd = media.loopingInfo.end / media.sampleRate;
    if (!Number.isFinite(loopStart) || !Number.isFinite(loopEnd) || loopEnd <= loopStart)
      throw Error("Invalid loop range for this recording.");
    // A loop plays one buffer round: the whole recording, decoded and joined.
    const stream = this.audio.stream(media.audio, media.sampleRate, media.channelLayout);
    this.audio.claim(this.owner, [{ stream }], RANK.library);
    let buffer;
    try {
      await this.activate();
      await this.audio.until(() => {
        if (gen !== this.generation) return true;
        if (stream.failed) throw stream.failed;
        return stream.covers();
      });
      if (gen !== this.generation) return;
      buffer = this.audio.join(stream);
      if (!buffer) throw Error("The recording has no decoded audio.");
    } finally {
      if (gen === this.generation) this.uncue();
    }
    const s = this.ctx.createBufferSource(),
      master = this.ctx.createGain();
    s.buffer = buffer;
    s.loop = true;
    s.loopStart = loopStart;
    s.loopEnd = loopEnd;
    master.gain.value = amplitude(mix.master ?? 0);
    s.connect(master).connect(this.outputBus());
    s.start();
    this.loopVoice = {
      sources: [s],
      master,
      end: Infinity,
      start: this.ctx.currentTime,
      duration: buffer.duration,
    };
    this.voices.add(this.loopVoice);
  }
  tick() {
    if (!this.ctx) return;
    this.feedAll();
    const now = this.ctx.currentTime;
    for (const v of [...this.voices])
      if (now >= v.end) {
        this.end(v);
        if (this.current === v) {
          this.current = null;
          this.onEnded?.(v);
        }
      }
  }
  // The gain of object `id` from `now` while game parameters glide
  // (sync.glides, times in context seconds), as [time, gain] points; null
  // when no glide moves it.
  glidePath(id: number, sync: GameSync, now: number, pieces = 16) {
    return glidePoints(id, this.nodes, this.settings, sync, now, pieces);
  }
  // Applies new state and game parameter values to everything playing, the
  // way Wwise does: each object waits for its state group's sync point, then
  // moves over that group's transition time. Parameters follow at once, or
  // along their glides (next.glides, times in context seconds).
  // `at` applies the change at that context time instead (offline renders).
  gameSync(next: GameSync, at?: number) {
    const before = this.sync;
    this.sync = next;
    if (!this.ctx) return;
    const now = at ?? this.ctx.currentTime;
    for (const v of this.voices) {
      if (!('segment' in v)) continue;
      if (v.faders?.size)
        moveFaders(v, {
          nodes: this.nodes,
          settings: this.settings,
          before,
          next,
          now,
          origin: v.start + cues(v.segment).entry / 1000 - v.offset,
          glidePath: (key: number, sync: GameSync, t: number) => this.glidePath(key, sync, t),
        });
      for (const f of v.filters ?? []) if (f.moves) this.tune(f, next, Math.max(now, v.start));
    }
  }
  // A layer's level for the mixer's strip, before the user-controlled
  // master (engine-levels.ts): read from the voice playing `segment`, or,
  // with none, worked out at the transport cursor `position`.
  layerDb(segment: PlayableSegment, track: SegmentTrack, take: number, position: number, mix: Mix) {
    const voice = this.current;
    if (voice?.segment === segment)
      return voiceLayerDb(voice, track.id, ancestors(segment.id, this.nodes), Math.max(this.ctx.currentTime, voice.start));
    return previewLayerDb({
      segment,
      track,
      take,
      position,
      mix,
      nodes: this.nodes,
      media: this.media,
      sync: this.sync,
      settings: this.settings,
      now: this.ctx?.currentTime ?? 0,
    });
  }
  layerGain(voice: Voice, id: number, mix: Mix) {
    return layerGain(voice, id, mix, this.nodes);
  }
  // Keep the system chain running while bypassed so releasing a fader
  // rejoins its current state transition or parameter glide.
  mixLayer(voice: Voice, id: number, layer: Layer, settings: Mix) {
    const overridden = settings.levels?.[id] != null,
      out = layer.out ?? layer.input;
    if (layer.overridden !== overridden) {
      out.disconnect();
      out.connect(overridden ? voice.volume : layer.automatic);
      const meter = voice.meters.get(id);
      if (overridden && meter) out.connect(meter.node);
      layer.overridden = overridden;
    }
    layer.input.gain.value = this.layerGain(voice, id, settings);
  }
  mix(settings: Mix = {}, voice = this.current) {
    if (this.loopVoice)
      this.loopVoice.master.gain.value = amplitude(settings.master ?? 0);
    if (!voice) return;
    voice.mix = settings;
    voice.volume.gain.value = amplitude(settings.master ?? 0);
    for (const [id, layer] of voice.layers) this.mixLayer(voice, id, layer, settings);
  }
}
