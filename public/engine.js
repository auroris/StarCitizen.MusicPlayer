import { recordingBytes } from "./recording-source.js";
import {
  Fader,
  amplitude,
  ancestors,
  envelope,
  hasGameSync,
  groupDb,
  mixedSync,
  parameterDb,
  list,
  syncAt,
  syncDb,
} from "./wwise.js";
import { cues } from "./music-logic.js";
import { ByteLRU } from "./engine-cache.js";
import { authoredDb, clipWindow, glidePoints, layerGain, syncMoves } from "./engine-policy.js";

export { ByteLRU, authoredDb, clipWindow, glidePoints, layerGain, syncMoves };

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
function clipAutomation(node, index) {
  return list(node?.pItems?.AkClipAutomation).filter(
    (a) => Number(a.uClipIndex) === index &&
      ["Volume", "FadeIn", "FadeOut"].includes(a.eAutoType?.label),
  );
}
function analyser(ctx) {
  const node = ctx.createAnalyser();
  node.fftSize = 2048;
  return { node, data: new Float32Array(node.fftSize) };
}
// Points a voice's faders at the game sync in force at `now`: state faders
// jump to their group's volume, the rest to their parameter volume or along
// a running glide (`glidePath(id, sync, now)`). Custom mixes sit at unity.
export function refreshFaders(voice, { nodes, sync, settings, now, glidePath, custom = false }) {
  for (const [id, fader] of voice.faders ?? []) {
    const state = voice.stateFaders?.get(id);
    if (state) state.set(custom ? 1 : amplitude(groupDb(id, nodes, sync)), now);
    const db = state ? parameterDb : syncDb;
    const gain = custom ? 1 : amplitude(db(id, nodes, syncAt(sync, now), settings));
    const path = !custom && glidePath?.(id, sync, now);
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
export class Player {
  constructor(media, nodes = {}) {
    this.nodes = nodes;
    this.media = media;
    this.generation = 0;
    this.voices = new Set();
    this.buffers = new ByteLRU(); // decoded audio, at most 300 MB
    this.inFlight = new Map();
    // The game-driven part of the mix: catalog defaults and transition times,
    // and the state and game parameter values currently in force.
    this.settings = {};
    this.sync = { groups: {}, parameters: {} };
  }
  async activate() {
    this.ctx ??= new AudioContext();
    await this.ctx.resume();
  }
  stop() {
    this.generation++;
    for (const v of this.voices) this.end(v);
    this.current = null;
    this.loopVoice = null;
  }
  end(v) {
    for (const s of v.sources) {
      try {
        s.stop();
      } catch {}
    }
    v.master.disconnect();
    this.voices.delete(v);
  }
  get cachedBytes() {
    return this.buffers.bytes;
  }
  async buffer(path) {
    const hit = this.buffers.touch(path);
    if (hit) return hit;
    // Audio a caller decoded ahead of time and is keeping ready.
    const held = this.pinned?.get(path);
    if (held) return held;
    const inflight = this.inFlight.get(path);
    if (inflight) return inflight;
    const task = (async () => {
      const b = await this.ctx.decodeAudioData(await recordingBytes(path));
      return this.buffers.add(path, b);
    })().finally(() => this.inFlight.delete(path));
    this.inFlight.set(path, task);
    return task;
  }
  async prepare(segment, variants) {
    const clips = [];
    for (const t of segment.tracks) {
      const sub = variants[t.id] ?? t.clips[0]?.trackID;
      for (const c of t.clips.filter((c) => c.trackID === sub)) {
        const path = c.audio || this.media[c.sourceID]?.audio;
        if (path) {
          const envelopes = clipAutomation(this.nodes[t.id], t.clips.indexOf(c));
          clips.push({ ...timing(c), path, track: t.id, envelopes });
        }
      }
    }
    if (!clips.length) throw Error("This selection has no resolved audio.");
    const buffers = new Map(
      await Promise.all(
        [...new Set(clips.map((x) => x.path))].map(async (p) => [
          p,
          await this.buffer(p),
        ]),
      ),
    );
    return { segment, clips, buffers };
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
  schedule(prepared, start, offset = 0, fade = 0, mix = {}) {
    const { segment, clips, buffers } = prepared,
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
        stateFaders.set(id, new Fader(state.gain, mix.custom ? 1 : amplitude(groupDb(id, this.nodes, this.sync))));
        node = node.connect(state);
      }
      const db = mixed ? parameterDb : syncDb;
      const gain = ctx.createGain();
      const fader = new Fader(
        gain.gain,
        mix.custom ? 1 : amplitude(db(id, this.nodes, syncAt(this.sync, start), this.settings)),
      );
      // A voice starting while a game parameter glides joins the glide.
      const path = !mix.custom && this.glidePath(id, this.sync, start);
      if (path) fader.follow(path, start);
      faders.set(id, fader);
      return node.connect(gain);
    };
    ancestors(segment.id, this.nodes)
      .reduce((node, id) => follow(id, node), volume)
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
      custom: Boolean(mix.custom),
      inherited,
      meters: new Map(),
      clipGains: new Map(),
      sources: [],
      layers: new Map(),
      end: start + segment.durationMs / 1000 - offset,
    };
    for (const c of clips) {
      const buffer = buffers.get(c.path);
      const { at, skip, startPos, len, repeats, span } = clipWindow(c, offset, buffer.duration, segment.durationMs / 1000);
      if (len <= 0) continue;
      if (!v.layers.has(c.track)) {
        const gain = ctx.createGain(),
          heard = follow(c.track, gain);
        heard.connect(volume);
        gain.gain.value = this.layerGain(v, c.track, mix);
        if (this.stereo) {
          const m = analyser(ctx);
          heard.connect(m.node);
          v.meters.set(c.track, m);
        }
        v.layers.set(c.track, gain);
      }
      const s = ctx.createBufferSource();
      s.buffer = buffer;
      let tail = s;
      const when = start + at;
      const gains = [];
      for (const automation of c.envelopes) {
        const steps = envelope(automation, skip + (c.envelopeSkip ?? 0));
        if (!steps.length) continue;
        const shaped = ctx.createGain();
        for (const step of steps)
          if (step.jump) shaped.gain.setValueAtTime(step.gain, when + step.at);
          else shaped.gain.linearRampToValueAtTime(step.gain, when + step.at);
        gains.push(shaped.gain);
        tail = tail.connect(shaped);
      }
      if (!v.clipGains.has(c.track)) v.clipGains.set(c.track, []);
      v.clipGains.get(c.track).push({ start: when, end: when + len, gains });
      tail.connect(v.layers.get(c.track));
      if (repeats) {
        s.loop = true;
        s.loopEnd = span;
      }
      s.start(when, startPos, len);
      v.sources.push(s);
    }
    this.voices.add(v);
    return v;
  }
  async play(segment, variants = {}, offset = 0, mix = {}) {
    this.stop();
    const gen = this.generation;
    await this.activate();
    const key = JSON.stringify([segment.id, variants]);
    const prepared =
      this.last?.key === key
        ? this.last.prepared
        : await this.prepare(segment, variants);
    if (gen === this.generation) this.last = { key, prepared };
    if (gen === this.generation)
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
    await this.activate();
    const buffer = await this.buffer(media.audio);
    if (gen !== this.generation) return;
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
      if (v.custom) continue;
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
    }
  }
  // Capture the mixer before clip envelopes and transport fades. A layer can
  // be between clips and still have a nonzero mixer setting.
  originalLevels(segment) {
    const now = this.ctx?.currentTime ?? 0;
    const sync = syncAt(this.sync, now);
    const voice = this.current?.segment === segment ? this.current : null;
    const level = id => {
      const fader = voice?.faders.get(id);
      const gameDb = fader
        ? 20 * Math.log10(fader.at(now) * (voice.stateFaders?.get(id)?.at(now) ?? 1))
        : syncDb(id, this.nodes, sync, this.settings);
      return authoredDb(id, this.nodes) + gameDb;
    };
    const inherited = ancestors(segment.id, this.nodes).reduce((sum, id) => sum + level(id), 0);
    const levels = {};
    for (const { id } of segment.tracks) {
      const db = inherited + level(id);
      if (db !== authoredDb(id, this.nodes)) levels[id] = db;
    }
    return levels;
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
      let gain = (voice.layers.get(id)?.gain.value ?? 0) * voice.master.gain.value;
      for (const key of [id, ...chain]) gain *= (voice.faders.get(key)?.at(now) ?? 1) * (voice.stateFaders?.get(key)?.at(now) ?? 1);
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
    const game = mix?.custom ? 0 : [id, ...chain].reduce(
      (db, key) => db + syncDb(key, this.nodes, syncAt(this.sync, this.ctx?.currentTime ?? 0), this.settings), 0,
    );
    return game + 20 * Math.log10(loudest * this.layerGain({ inherited }, id, mix));
  }
  layerGain(voice, id, mix) {
    return layerGain(voice, id, mix, this.nodes);
  }
  mix(settings = {}, voice = this.current) {
    if (this.loopVoice)
      this.loopVoice.master.gain.value = amplitude(settings.master ?? 0);
    if (!voice) return;
    const custom = Boolean(settings.custom);
    if (custom !== voice.custom) {
      voice.custom = custom;
      refreshFaders(voice, {
        nodes: this.nodes,
        sync: this.sync,
        settings: this.settings,
        now: this.ctx.currentTime,
        glidePath: (id, sync, now) => this.glidePath(id, sync, now),
        custom,
      });
    }
    voice.volume.gain.value = amplitude(settings.master ?? 0);
    for (const [id, gain] of voice.layers)
      gain.gain.value = this.layerGain(voice, id, settings);
  }
}
