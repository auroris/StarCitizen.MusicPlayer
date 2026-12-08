// The Web Audio player of the Library and of Music Logic. prepare() lists
// what a piece plays for chosen sub-tracks (its clips and their recordings);
// schedule() makes a voice of it: one audio graph from a start time, where
//   clip → its envelopes → its filters → [sub-track gain] → the track's layer
//   (manual level, then the track's game-sync faders) → the objects above it
//   (their faders) → volume → master → output.
// A switch track's sub-tracks play in turn inside the one voice: each has a
// gain of its own into the track's layer, which follows the fades of the
// swaps the voice is given (schedule(…, swaps), then swap(voice, swaps) as
// they change). Its audio is subTrack(prepared, track, take), a piece of its
// own for claim(), primed() and complete(). A track that is no switch track
// feeds its layer directly; the Library's voices have no swaps.
import {
  Fader,
  amplitude,
  ancestors,
  cutoffHz,
  envelope,
  evaluate,
  filterUse,
  filterValue,
  hasGameSync,
  groupDb,
  mixedSync,
  parameterDb,
  list,
  syncAt,
  syncDb,
  writePoints,
} from "./wwise.js";
import { cues, switchTracks, takeClips, takeOf } from "./music-logic.js";
import { RATE } from "./music-engine-catalog.js";
import { valueAt } from "./music-engine-envelope.js";
import { PIECE, Recordings } from "./recordings.js";
import { authoredDb, clipNeed, clipRun, clipWindow, glidePoints, layerGain, stretchWindow, syncMoves, takeStretches } from "./engine-policy.js";

export { authoredDb, clipWindow, glidePoints, layerGain, syncMoves };

const AHEAD = 8, // seconds before it sounds that a piece gets its audio node
  JOIN = 0.02, // how soon after now a late piece joins in
  PRIME = 2, // a voice starts once what sounds in its first seconds is decoded
  OPENING = PIECE / RATE; // seconds of a track decoded before it is played

export function timing(clip) {
  const offset = Number(clip.fBeginTrimOffset) / 1000;
  const at = (Number(clip.fPlayAt) + Number(clip.fBeginTrimOffset)) / 1000;
  const length =
    (Number(clip.fSrcDuration) -
      Number(clip.fBeginTrimOffset) +
      Number(clip.fEndTrimOffset)) /
    1000;
  return {
    at: Math.max(0, at),
    envelopeSkip: Math.max(0, -at),
    offset: offset + Math.max(0, -at),
    length: length + Math.min(0, at),
    source: Number(clip.fSrcDuration) / 1000,
  };
}
const FILTERS = [["LPF", "lowpass"], ["HPF", "highpass"]],
  SWEEP = 0.1, // seconds between the points of a moving cutoff
  SWEEPS = 600; // at most this many
// A clip's LPF or HPF automation: an offset to its track's filter over the clip.
function filterAutomation(node, index, name) {
  return list(node?.pItems?.AkClipAutomation).find((a) => Number(a.uClipIndex) === index && a.eAutoType?.label === name);
}
function clipAutomation(node, index) {
  return list(node?.pItems?.AkClipAutomation).filter(
    (a) => Number(a.uClipIndex) === index &&
      ["Volume", "FadeIn", "FadeOut"].includes(a.eAutoType?.label),
  );
}
// A context that plays, at the recordings' rate where the browser allows.
function liveContext() {
  try {
    return new AudioContext({ sampleRate: RATE });
  } catch {
    return new AudioContext();
  }
}
// True for a context that renders its whole graph in one go.
const offline = (ctx) => typeof ctx.startRendering === "function";
function analyser(ctx) {
  const node = ctx.createAnalyser();
  node.fftSize = 2048;
  return { node, data: new Float32Array(node.fftSize) };
}
// Points a voice's faders at the game sync in force at `now`: state faders
// jump to their group's volume, the rest to their parameter volume or along
// a running glide (`glidePath(id, sync, now)`).
export function refreshFaders(voice, { nodes, sync, settings, now, glidePath }) {
  for (const [id, fader] of voice.faders ?? []) {
    const state = voice.stateFaders?.get(id);
    if (state) state.set(amplitude(groupDb(id, nodes, sync)), now);
    const db = state ? parameterDb : syncDb;
    const gain = amplitude(db(id, nodes, syncAt(sync, now), settings));
    const path = glidePath?.(id, sync, now);
    if (path) fader.follow(path, now);
    else fader.set(gain, now);
  }
}
// Moves `param` onto gain points (seconds, [time, gain, jump]) from `now` on:
// what it was doing is held at `now` (cancelAndHoldAtTime where the browser
// has it), then it jumps to the points' gain where they take over and
// follows the rest (writePoints).
export function automate(param, points, now) {
  const t0 = Math.max(now, points[0]?.[0] ?? now);
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now);
  else param.cancelScheduledValues(now);
  writePoints(param, [[t0, valueAt(points, t0), true], ...points.filter(([t]) => t > t0)]);
}
export function peak(meter) {
  if (!meter) return 0;
  meter.node.getFloatTimeDomainData(meter.data);
  let max = 0;
  for (const x of meter.data) max = Math.max(max, Math.abs(x));
  return max;
}
// The Player's audio comes from a Recordings store (public/recordings.js),
// in pieces: it claims what it is to play and the store decodes that, the
// part heard first before the rest. Players may share a store; `owner` names
// this one's own claim (the track cued or playing).
// Voices play through the low-pass and high-pass filters the game's data
// gives their tracks (see filter()), in the Library as in Music Logic.
export class Player {
  constructor(media, nodes = {}, audio = new Recordings()) {
    this.nodes = nodes;
    this.media = media;
    this.audio = audio;
    this.owner = "library";
    this.generation = 0;
    this.voices = new Set();
    // The game-driven part of the mix: catalog defaults and transition times,
    // and the state and game parameter values currently in force.
    this.settings = {};
    this.sync = { groups: {}, parameters: {} };
  }
  async activate() {
    // At the recordings' own rate, pieces played one after another meet on
    // exact frames.
    this.ctx ??= liveContext();
    await this.ctx.resume();
  }
  stop() {
    this.generation++;
    for (const v of this.voices) this.end(v);
    this.current = null;
    this.loopVoice = null;
    this.audio.poke(); // whoever waits for audio sees it is no longer wanted
  }
  end(v) {
    for (const s of v.sources) {
      try {
        s.stop();
      } catch {}
    }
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
  prepare(segment, variants = {}) {
    const clips = segment.tracks.flatMap((t) => this.clipsOf(t, takeOf(t, variants)));
    if (!clips.length) throw Error("This selection has no resolved audio.");
    return { segment, takes: variants, clips };
  }
  // The clips one sub-track of a track plays (music-logic.js: takeClips),
  // each with its timing, its automation and the stream of its recording.
  clipsOf(track, take) {
    const node = this.nodes[track.id];
    return takeClips(track, take, this.media).map(({ clip, index, path }) => ({
      ...timing(clip),
      path,
      track: track.id,
      take,
      envelopes: clipAutomation(node, index),
      sweeps: Object.fromEntries(FILTERS.map(([name]) => [name, filterAutomation(node, index, name)])),
      stream: this.audio.stream(path, this.media[clip.sourceID]?.sampleRate),
    }));
  }
  // One sub-track of a piece's track as a piece of its own, { segment,
  // clips }, for claim(), primed(), failure() and complete(): the audio a
  // switch track changes to. The same object each time for a prepared
  // piece; null when the sub-track has no audio.
  subTrack(prepared, trackId, take) {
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
  lengthOf(c) {
    return c.stream.seconds ?? (c.source > 0 ? c.source : Infinity);
  }
  // Has the store decode, under `owner`, what `items` need and drop what
  // that owner claimed before: [{ prepared, at, until, ahead }]. All of a
  // piece's audio by default, what sounds at `at` seconds first; with
  // `ahead`, only what sounds from `at` (up to `until`). Lower ranks first.
  claim(owner, items = [], rank = 0) {
    const wants = [];
    for (const { prepared, at = 0, until, ahead = false } of items)
      for (const c of prepared.clips ?? []) {
        const need = clipNeed(c, this.lengthOf(c), prepared.segment.durationMs / 1000, at, until, ahead);
        if (need) wants.push({ stream: c.stream, ...need });
      }
    this.audio.claim(owner, wants, rank);
  }
  release(owner) {
    this.audio.release(owner);
  }
  // True once what a piece sounds in the first seconds from `at` is decoded
  // (a recording that failed stays silent and is not waited for): every
  // piece those seconds reach, not only the first, or the next would join
  // late. A repeating clip needs its recording round once at most; what lies
  // past a recording's end is not waited for.
  primed(prepared, at = 0) {
    const seconds = prepared.segment.durationMs / 1000;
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
  failure(prepared) {
    return (prepared.clips ?? []).find((c) => c.stream.failed)?.stream.failed ?? null;
  }
  // Resolves once all of a piece's audio is decoded (something must claim it).
  complete(prepared) {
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
  cue(segment, variants = {}, at = 0, all = false) {
    const key = JSON.stringify([segment.id, variants]);
    const prepared = this.last?.key === key ? this.last.prepared : this.prepare(segment, variants);
    this.last = { key, prepared };
    this.claim(this.owner, [all ? { prepared, at } : { prepared, at, until: at + OPENING, ahead: true }]);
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
      if (typeof AudioContext !== "undefined" && ctx instanceof AudioContext) {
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
  schedule(prepared, start, offset = 0, fade = 0, mix = {}, swaps = []) {
    const { segment, clips } = prepared,
      ctx = this.ctx,
      master = ctx.createGain();
    const volume = ctx.createGain();
    const v = {
      id: segment.id,
      segment,
      start,
      offset,
      master,
      prepared,
      volume,
      faders: new Map(),
      stateFaders: new Map(),
      inherited: ancestors(segment.id, this.nodes).reduce((sum, id) => sum + authoredDb(id, this.nodes), 0),
      mix,
      meters: new Map(),
      clipGains: new Map(),
      filters: [],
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
    v.systemBus = ctx.createGain();
    ancestors(segment.id, this.nodes)
      .reduce((node, id) => this.follow(v, id, node, start), v.systemBus)
      .connect(volume)
      .connect(master)
      .connect(this.outputBus());
    volume.gain.value = amplitude(mix.master ?? 0);
    writePoints(master.gain, [[start, fade ? 0 : 1, true], ...(fade ? [[start + fade, 1, false]] : [])]);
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
  follow(v, id, node, at) {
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
  // input (the manual level, see mixLayer()) feeds its game-sync faders,
  // then the objects above it.
  layer(v, track, at) {
    if (!v.layers.has(track)) {
      const ctx = this.ctx,
        input = ctx.createGain(),
        automatic = ctx.createGain();
      const heard = this.follow(v, track, automatic, at);
      heard.connect(v.systemBus);
      if (this.stereo) {
        const meter = analyser(ctx);
        heard.connect(meter.node);
        v.meters.set(track, meter);
      }
      const layer = { input, automatic, overridden: undefined };
      v.layers.set(track, layer);
      this.mixLayer(v, track, layer, v.mix);
    }
    return v.layers.get(track);
  }
  // Clip `c` in voice `v` over its window `w` (clipWindow): its envelopes
  // shape one chain, then its filters, into `out`; each piece of its audio
  // plays through (feed()). Returns its feed.
  addClip(v, c, w, out) {
    const ctx = this.ctx,
      { at, skip, len } = w,
      when = v.start + at,
      gains = [];
    let head = null,
      tail = null;
    for (const automation of c.envelopes) {
      const steps = envelope(automation, skip + (c.envelopeSkip ?? 0));
      if (!steps.length) continue;
      const shaped = ctx.createGain();
      writePoints(shaped.gain, steps.map(([at, gain, jump]) => [when + at, gain, jump]));
      gains.push(shaped.gain);
      if (tail) tail.connect(shaped);
      else head = shaped;
      tail = shaped;
    }
    if (!v.clipGains.has(c.track)) v.clipGains.set(c.track, []);
    const shown = { start: when, end: when + len, gains };
    v.clipGains.get(c.track).push(shown);
    const before = v.filters.length,
      into = this.filter(v, c, when, skip + (c.envelopeSkip ?? 0), out);
    tail?.connect(into);
    const f = { stream: c.stream, clip: c, w, when, cursor: 0, into: head ?? into, sources: [], filters: v.filters.slice(before), shown };
    v.feeds.push(f);
    return f;
  }
  // Gives a sounding voice its switch tracks' swaps anew (as schedule() takes
  // them): a swap added later, or one not yet heard taken back or replaced.
  // What already plays goes on; from now, each sub-track follows its fades.
  swap(v, swaps = []) {
    this.restretch(v, swaps, Math.max(this.ctx.currentTime ?? 0, v.start));
    this.feed(v);
  }
  // Each switch track plays its sub-tracks in stretches (takeStretches): a
  // stretch already playing keeps its audio nodes, and only its end moves;
  // one no longer wanted stops; a new one gets its clips, through the gain
  // of its sub-track, which follows the fades of all its stretches from `now`.
  restretch(v, swaps, now) {
    v.swaps = swaps;
    const wanted = new Map();
    for (const id of v.switched) {
      const track = v.segment.tracks.find((t) => t.id === id),
        own = swaps.filter((s) => s.track === id);
      for (const s of takeStretches(takeOf(track, v.prepared.takes), own, v.start, v.end))
        wanted.set(id + "|" + s.take + "|" + s.from, { ...s, track: id });
    }
    for (const [key, s] of v.stretches)
      if (!wanted.has(key)) {
        v.stretches.delete(key);
        for (const f of s.feeds) this.drop(v, f);
      }
    for (const [key, s] of wanted) {
      const had = v.stretches.get(key);
      if (had) {
        had.gain = s.gain;
        if (had.until !== s.until) {
          had.until = s.until;
          for (const f of had.feeds) {
            f.w = this.stretch(v, f.clip, had);
            // Audio already started past the new end stops there (its fade-out
            // is over by then), or it would play on under the sub-track's gain
            // and double the stretch that brings the sub-track back. Should
            // the end move later again, feed() goes on from there.
            const end = Math.max(0, Math.round(f.w.len * f.stream.rate));
            if (f.cursor <= end) continue;
            f.cursor = end;
            const t = this.moment(f, end);
            for (const source of f.sources) {
              try {
                source.stop(t);
              } catch {}
            }
          }
        }
        continue;
      }
      const feeds = [];
      for (const c of this.subTrack(v.prepared, s.track, s.take)?.clips ?? []) {
        // A clip the stretch's end leaves out now is kept: the end may move.
        if (c.stream.failed || !(this.stretch(v, c, { from: s.from }).len > 0)) continue;
        feeds.push(this.addClip(v, c, this.stretch(v, c, s), this.takeGain(v, s.track, s.take, now)));
      }
      v.stretches.set(key, { ...s, feeds });
    }
    for (const [key, g] of v.takeGains) {
      const points = [...v.stretches.values()]
        .filter((s) => s.track + "|" + s.take === key)
        .sort((a, b) => a.from - b.from)
        .flatMap((s) => s.gain);
      const stamp = JSON.stringify(points);
      if (stamp === g.stamp) continue;
      g.stamp = stamp;
      automate(g.node.gain, points.length ? points : [[now, 1, true]], now);
    }
  }
  // Where clip `c` plays in a stretch { from, until } of voice `v`.
  stretch(v, c, { from, until = Infinity }) {
    return stretchWindow(c, v.offset, this.lengthOf(c), v.segment.durationMs / 1000, from - v.start, until - v.start);
  }
  // The gain one sub-track of a switch track plays through, into its layer.
  takeGain(v, track, take, at) {
    const key = track + "|" + take;
    if (!v.takeGains.has(key)) {
      const node = this.ctx.createGain();
      node.connect(this.layer(v, track, at).input);
      v.takeGains.set(key, { node, stamp: "[]" });
    }
    return v.takeGains.get(key).node;
  }
  // Takes a clip's feed out of a voice: its audio nodes stop, its filters
  // no longer follow the game sync.
  drop(v, f) {
    for (const s of f.sources) {
      try {
        s.stop();
      } catch {}
      const i = v.sources.indexOf(s);
      if (i >= 0) v.sources.splice(i, 1);
    }
    f.sources = [];
    v.feeds = v.feeds.filter((x) => x !== f);
    v.filters = v.filters.filter((x) => !f.filters.includes(x));
    const shown = v.clipGains.get(f.clip.track);
    if (shown) v.clipGains.set(f.clip.track, shown.filter((x) => x !== f.shown));
  }
  // The low-pass and high-pass filters a clip plays through: what its track
  // and the objects above it are set to, with
  // the offsets of the game's states and parameters and of the clip's own
  // automation. Returns the node the clip feeds: the first filter, or `out`
  // when it has none.
  filter(v, c, when, skip, out) {
    const chain = [c.track, ...ancestors(v.segment.id, this.nodes)];
    let first = out;
    for (const [name, type] of [...FILTERS].reverse()) {
      const uses = chain.map((id) => filterUse(id, this.nodes, name)),
        automation = c.sweeps?.[name];
      if (!automation && !uses.some((u) => u.set || u.moves)) continue;
      const node = this.ctx.createBiquadFilter();
      node.type = type;
      // Flat to the cutoff (Butterworth): Web Audio takes these two types' Q in dB.
      node.Q.value = 20 * Math.log10(Math.SQRT1_2);
      node.connect(first);
      first = node;
      const f = { name, param: node.frequency, chain, automation, when, skip, moves: uses.some((u) => u.moves) };
      v.filters.push(f);
      this.tune(f, this.sync, v.start);
    }
    return first;
  }
  // Sets a filter's cutoff from `from` on: where it stands, and along the
  // clip's automation and the game parameters still gliding.
  tune(f, sync, from) {
    const points = f.automation?.pArrayGraphPoints?.AkRTPCGraphPoint,
      hz = (t) => {
        const at = syncAt(sync, t);
        let value = f.chain.reduce((sum, id) => sum + filterValue(id, this.nodes, at, this.settings, f.name), 0);
        if (points) value += evaluate(points, t - f.when + f.skip);
        return cutoffHz(f.name, value);
      };
    const ends = Object.values(sync?.glides ?? {}).map((g) => g.end);
    if (points) ends.push(f.when - f.skip + Number(list(points).at(-1)?.From ?? 0));
    const until = Math.max(from, ...ends),
      steps = Math.min(SWEEPS, Math.ceil((until - from) / SWEEP)),
      sweep = [[from, hz(from), true]];
    for (let k = 1; k <= steps; k++) {
      const t = from + ((until - from) * k) / steps;
      sweep.push([t, hz(t), false]);
    }
    writePoints(f.param, sweep, from);
  }
  // Gives a voice's clips the audio nodes for the pieces decoded so far that
  // sound soon. A context that renders offline takes everything at once. A
  // piece that was not decoded by its moment joins late, part-way in: other
  // layers are not held back for it.
  feed(v) {
    const ctx = this.ctx,
      live = !offline(ctx),
      now = ctx.currentTime ?? 0;
    for (const f of v.feeds ?? []) {
      const r = f.stream.rate;
      for (;;) {
        const run = clipRun(f.w, r, f.cursor);
        if (!run || (f.stream.total != null && run.from >= f.stream.total)) break;
        const when = this.moment(f, f.cursor);
        if (live && when > now + AHEAD) break;
        if (live && when < now) {
          f.cursor += Math.max(1, Math.ceil((now + JOIN - when) * r));
          continue;
        }
        const piece = f.stream.find(run.from);
        if (!piece) break;
        const inside = run.from - piece.start,
          frames = Math.min(run.frames, piece.frames - inside);
        const s = ctx.createBufferSource();
        s.buffer = piece.buffer;
        s.connect(f.into);
        // To the piece's own end unless the clip stops short of it.
        if (inside + frames < piece.frames) s.start(when, inside / r, frames / r);
        else s.start(when, inside / r);
        s.onended = () => {
          for (const list of [v.sources, f.sources ?? []]) {
            const i = list.indexOf(s);
            if (i >= 0) list.splice(i, 1);
          }
        };
        v.sources.push(s);
        f.sources?.push(s);
        f.cursor += frames;
      }
    }
  }
  // The context time at which `cursor` frames into feed `f`'s window sound.
  // A clip starts on one of the context's own frames.
  moment(f, cursor) {
    const rate = this.ctx.sampleRate,
      r = f.stream.rate;
    f.frame ??= rate > 0 ? Math.round(f.when * rate) : null;
    if (rate > 0 && rate === r) return (f.frame + cursor) / rate;
    return (f.frame == null ? f.when : f.frame / rate) + cursor / r;
  }
  feedAll() {
    for (const v of this.voices) {
      try {
        this.feed(v);
      } catch {}
    }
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
  async play(segment, variants = {}, offset = 0, mix = {}) {
    this.stop();
    const gen = this.generation,
      current = () => gen === this.generation;
    const prepared = this.cue(segment, variants, offset, true);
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
  }
  async loop(id, mix = {}) {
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
    const stream = this.audio.stream(media.audio, media.sampleRate);
    this.audio.claim(this.owner, [{ stream }]);
    await this.activate();
    await this.audio.until(() => {
      if (gen !== this.generation) return true;
      if (stream.failed) throw stream.failed;
      return stream.covers();
    });
    if (gen !== this.generation) return;
    const buffer = this.audio.join(stream);
    this.audio.release(this.owner);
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
        if (this.current === v) this.current = null;
      }
  }
  // The gain of object `id` from `now` while game parameters glide
  // (sync.glides, times in context seconds), as [time, gain] points; null
  // when no glide moves it.
  glidePath(id, sync, now, pieces = 16) {
    return glidePoints(id, this.nodes, this.settings, sync, now, pieces);
  }
  // Applies new state and game parameter values to everything playing, the
  // way Wwise does: each object waits for its state group's sync point, then
  // moves over that group's transition time. Parameters follow at once, or
  // along their glides (next.glides, times in context seconds).
  // `at` applies the change at that context time instead (offline renders).
  gameSync(next, at) {
    const before = this.sync;
    this.sync = next;
    if (!this.ctx) return;
    const now = at ?? this.ctx.currentTime;
    for (const v of this.voices) {
      for (const [id, fader] of v.faders ?? []) {
        const state = v.stateFaders?.get(id);
        const origin = v.start + cues(v.segment).entry / 1000 - v.offset;
        const moves = syncMoves({
          id,
          voiceId: v.id,
          nodes: this.nodes,
          settings: this.settings,
          before,
          next,
          now,
          origin,
          state: Boolean(state),
          glidePath: (key, sync, t) => this.glidePath(key, sync, t),
        });
        for (const m of moves) {
          const target = m.fader === "state" ? state : fader;
          if (m.path) target.follow(m.path, now);
          else target.set(m.gain, now, m.start, m.seconds);
        }
      }
      for (const f of v.filters ?? []) if (f.moves) this.tune(f, next, Math.max(now, v.start));
    }
  }
  // Layer gain before the user-controlled master. Overlapping clips share
  // a strip, so display the highest active clip gain.
  layerDb(segment, track, take, position, mix) {
    const id = track.id, chain = ancestors(segment.id, this.nodes);
    const voice = this.current;
    let loudest = 0;
    if (voice?.segment === segment) {
      const now = Math.max(this.ctx.currentTime, voice.start);
      for (const clip of voice.clipGains.get(id) ?? []) {
        if (now >= clip.start && now < clip.end)
          loudest = Math.max(loudest, clip.gains.reduce((g, p) => g * p.value, 1));
      }
      const layer = voice.layers.get(id);
      if (!layer) return -Infinity;
      let gain = layer.input.gain.value * voice.master.gain.value;
      if (!layer.overridden) {
        for (const key of [id, ...chain]) gain *= (voice.faders.get(key)?.at(now) ?? 1) * (voice.stateFaders?.get(key)?.at(now) ?? 1);
      }
      return 20 * Math.log10(gain * loudest);
    }
    // With no audio graph, preview the same mix at the transport cursor.
    for (const { clip, index } of takeClips(track, take ?? takeOf(track), this.media)) {
      const { at, length, envelopeSkip } = timing(clip);
      if (position < at || position >= at + length) continue;
      let gain = 1;
      for (const a of clipAutomation(this.nodes[id], index))
        gain *= envelope(a, position - at + envelopeSkip)[0]?.[1] ?? 1;
      loudest = Math.max(loudest, gain);
    }
    const inherited = chain.reduce((db, key) => db + authoredDb(key, this.nodes), 0);
    const game = mix?.levels?.[id] != null ? 0 : [id, ...chain].reduce(
      (db, key) => db + syncDb(key, this.nodes, syncAt(this.sync, this.ctx?.currentTime ?? 0), this.settings), 0,
    );
    return game + 20 * Math.log10(loudest * this.layerGain({ inherited }, id, mix));
  }
  layerGain(voice, id, mix) {
    return layerGain(voice, id, mix, this.nodes);
  }
  // Keep the system chain running while bypassed so releasing a fader
  // rejoins its current state transition or parameter glide.
  mixLayer(voice, id, layer, settings) {
    const overridden = settings.levels?.[id] != null;
    if (layer.overridden !== overridden) {
      layer.input.disconnect();
      layer.input.connect(overridden ? voice.volume : layer.automatic);
      const meter = voice.meters.get(id);
      if (overridden && meter) layer.input.connect(meter.node);
      layer.overridden = overridden;
    }
    layer.input.gain.value = this.layerGain(voice, id, settings);
  }
  mix(settings = {}, voice = this.current) {
    if (this.loopVoice)
      this.loopVoice.master.gain.value = amplitude(settings.master ?? 0);
    if (!voice) return;
    voice.mix = settings;
    voice.volume.gain.value = amplitude(settings.master ?? 0);
    for (const [id, layer] of voice.layers) this.mixLayer(voice, id, layer, settings);
  }
}
