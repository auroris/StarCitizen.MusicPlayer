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
} from "./wwise.js";
import { cues } from "./music-logic.js";
import { RATE } from "./music-engine-catalog.js";
import { PIECE, Recordings } from "./recordings.js";
import { authoredDb, clipNeed, clipRun, clipWindow, glidePoints, layerGain, syncMoves } from "./engine-policy.js";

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
// `filtering` (off unless set): voices play through the low-pass and
// high-pass filters the game's data gives their tracks (see filter()).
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
    const clips = [];
    for (const t of segment.tracks) {
      const sub = variants[t.id] ?? t.clips[0]?.trackID;
      for (const c of t.clips.filter((c) => c.trackID === sub)) {
        const info = this.media[c.sourceID],
          path = c.audio || info?.audio;
        if (path) {
          const index = t.clips.indexOf(c),
            envelopes = clipAutomation(this.nodes[t.id], index),
            sweeps = Object.fromEntries(FILTERS.map(([name]) => [name, filterAutomation(this.nodes[t.id], index, name)]));
          clips.push({ ...timing(c), path, track: t.id, envelopes, sweeps, stream: this.audio.stream(path, info?.sampleRate) });
        }
      }
    }
    if (!clips.length) throw Error("This selection has no resolved audio.");
    return { segment, clips };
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
  // (a recording that failed stays silent and is not waited for).
  primed(prepared, at = 0) {
    const seconds = prepared.segment.durationMs / 1000;
    for (const c of prepared.clips ?? []) {
      if (c.stream.failed) continue;
      const w = clipWindow(c, at, this.lengthOf(c), Math.min(seconds, at + PRIME));
      if (w.len > 0 && !c.stream.find(Math.round(w.startPos * c.stream.rate))) return false;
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
  // `tracks`: { only } or { except } (track ids) plays part of the piece.
  schedule(prepared, start, offset = 0, fade = 0, mix = {}, tracks = null) {
    const { segment, clips } = prepared,
      ctx = this.ctx,
      master = ctx.createGain();
    const volume = ctx.createGain(),
      faders = new Map(), stateFaders = new Map();
    // Objects with states or game parameter curves get a gain of their own
    // that gameSync() moves during playback.
    const follow = (id, node) => {
      if (!hasGameSync(id, this.nodes)) return node;
      const mixed = mixedSync(id, this.nodes);
      if (mixed) {
        const state = ctx.createGain();
        stateFaders.set(id, new Fader(state.gain, amplitude(groupDb(id, this.nodes, this.sync))));
        node = node.connect(state);
      }
      const db = mixed ? parameterDb : syncDb;
      const gain = ctx.createGain();
      const fader = new Fader(
        gain.gain,
        amplitude(db(id, this.nodes, syncAt(this.sync, start), this.settings)),
      );
      // A voice starting while a game parameter glides joins the glide.
      const path = this.glidePath(id, this.sync, start);
      if (path) fader.follow(path, start);
      faders.set(id, fader);
      return node.connect(gain);
    };
    const systemBus = ctx.createGain();
    ancestors(segment.id, this.nodes)
      .reduce((node, id) => follow(id, node), systemBus)
      .connect(volume)
      .connect(master)
      .connect(this.outputBus());
    volume.gain.value = amplitude(mix.master ?? 0);
    const inherited = ancestors(segment.id, this.nodes).reduce(
      (sum, id) => sum + authoredDb(id, this.nodes),
      0,
    );
    master.gain.setValueAtTime(fade ? 0 : 1, start);
    if (fade) master.gain.linearRampToValueAtTime(1, start + fade);
    const v = {
      id: segment.id,
      segment,
      start,
      offset,
      master,
      prepared,
      volume,
      faders, stateFaders,
      inherited,
      meters: new Map(),
      clipGains: new Map(),
      filters: [],
      sources: [],
      feeds: [],
      layers: new Map(),
      end: start + segment.durationMs / 1000 - offset,
    };
    for (const c of clips) {
      if (c.stream.failed) continue;
      if (tracks?.only ? !tracks.only.includes(c.track) : tracks?.except?.includes(c.track)) continue;
      const w = clipWindow(c, offset, this.lengthOf(c), segment.durationMs / 1000);
      const { at, skip, len } = w;
      if (!(len > 0)) continue;
      if (!v.layers.has(c.track)) {
        const input = ctx.createGain(), automatic = ctx.createGain();
        const heard = follow(c.track, automatic);
        heard.connect(systemBus);
        if (this.stereo) {
          const meter = analyser(ctx);
          heard.connect(meter.node);
          v.meters.set(c.track, meter);
        }
        const layer = { input, automatic, overridden: undefined };
        v.layers.set(c.track, layer);
        this.mixLayer(v, c.track, layer, mix);
      }
      // The clip's envelopes shape one chain; each piece of it plays through.
      const when = start + at;
      const gains = [];
      let head = null,
        tail = null;
      for (const automation of c.envelopes) {
        const steps = envelope(automation, skip + (c.envelopeSkip ?? 0));
        if (!steps.length) continue;
        const shaped = ctx.createGain();
        for (const step of steps)
          if (step.jump) shaped.gain.setValueAtTime(step.gain, when + step.at);
          else shaped.gain.linearRampToValueAtTime(step.gain, when + step.at);
        gains.push(shaped.gain);
        if (tail) tail.connect(shaped);
        else head = shaped;
        tail = shaped;
      }
      if (!v.clipGains.has(c.track)) v.clipGains.set(c.track, []);
      v.clipGains.get(c.track).push({ start: when, end: when + len, gains });
      const into = this.filtering ? this.filter(v, c, when, skip + (c.envelopeSkip ?? 0), v.layers.get(c.track).input) : v.layers.get(c.track).input;
      tail?.connect(into);
      v.feeds.push({ stream: c.stream, w, when, cursor: 0, into: head ?? into });
    }
    this.voices.add(v);
    this.feed(v);
    if (!offline(ctx)) this.watch();
    return v;
  }
  // The low-pass and high-pass filters a clip plays through (`filtering`
  // players only): what its track and the objects above it are set to, with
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
      steps = Math.min(SWEEPS, Math.ceil((until - from) / SWEEP));
    f.param.cancelScheduledValues(from);
    f.param.setValueAtTime(hz(from), from);
    for (let k = 1; k <= steps; k++) {
      const t = from + ((until - from) * k) / steps;
      f.param.linearRampToValueAtTime(hz(t), t);
    }
  }
  // Gives a voice's clips the audio nodes for the pieces decoded so far that
  // sound soon. A context that renders offline takes everything at once. A
  // piece that was not decoded by its moment joins late, part-way in: other
  // layers are not held back for it.
  feed(v) {
    const ctx = this.ctx,
      live = !offline(ctx),
      now = ctx.currentTime ?? 0,
      rate = ctx.sampleRate;
    for (const f of v.feeds ?? []) {
      const r = f.stream.rate,
        exact = rate > 0 && rate === r;
      // A clip starts on one of the context's own frames.
      f.frame ??= rate > 0 ? Math.round(f.when * rate) : null;
      for (;;) {
        const run = clipRun(f.w, r, f.cursor);
        if (!run || (f.stream.total != null && run.from >= f.stream.total)) break;
        const when = exact ? (f.frame + f.cursor) / rate : (f.frame == null ? f.when : f.frame / rate) + f.cursor / r;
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
          const i = v.sources.indexOf(s);
          if (i >= 0) v.sources.splice(i, 1);
        };
        v.sources.push(s);
        f.cursor += frames;
      }
    }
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
    for (const [index, clip] of track.clips.entries()) {
      if (clip.trackID !== (take ?? track.clips[0]?.trackID) ||
          !(clip.audio || this.media[clip.sourceID]?.audio)) continue;
      const { at, length, envelopeSkip } = timing(clip);
      if (position < at || position >= at + length) continue;
      let gain = 1;
      for (const a of clipAutomation(this.nodes[id], index))
        gain *= envelope(a, position - at + envelopeSkip)[0]?.gain ?? 1;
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
    voice.volume.gain.value = amplitude(settings.master ?? 0);
    for (const [id, layer] of voice.layers) this.mixLayer(voice, id, layer, settings);
  }
}
