import {
  Fader,
  envelope,
  hasGameSync,
  meterOf,
  syncChange,
  syncDb,
  syncTime,
} from "./wwise.js";
export const list = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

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
    offset: offset + Math.max(0, -at),
    length: length + Math.min(0, at),
    source: Number(clip.fSrcDuration) / 1000,
  };
}
function ancestors(id, nodes) {
  const result = [];
  while (id && nodes[id] && !result.includes(id)) {
    result.push(id);
    id = nodes[id].parent?.[0];
  }
  return result;
}
export function transition(from, to, nodes) {
  const src = ancestors(from, nodes),
    dst = ancestors(to, nodes);
  for (const id of src.filter((k) => dst.includes(k))) {
    const rules = list(nodes[id].pRules?.AkMusicTransitionRule);
    const matches = (ids, branch) =>
      list(ids).some((i) => i === "-1" || branch.includes(i));
    const rule = rules
      .slice()
      .reverse()
      .find((r) => matches(r.srcID, src) && matches(r.dstID, dst));
    if (!rule) continue;
    const a = rule.AkMusicTransSrcRule,
      b = rule.AkMusicTransDstRule;
    const sync = a.eSyncType?.label;
    const supported =
      ["Immediate", "ExitMarker", "NextBeat", "NextBar"].includes(sync) &&
      b.eEntryType?.label === "EntryMarker" &&
      +rule.AllocTransObjectFlag === 0 &&
      !+a.iFadeOffset &&
      !+b.iFadeOffset &&
      !+a.uCueFilterHash &&
      !+b.uCueFilterHash &&
      !+b.uJumpToID &&
      !+b.bDestMatchSourceCueName &&
      [a, b].every(
        (x) => !+x.transitionTime || x.eFadeCurve?.label === "Linear",
      );
    return { rule, supported, sync, a, b, container: id };
  }
  return null;
}
export function markers(segment) {
  const rows = list(segment.markers?.AkMusicMarkerWwise);
  return {
    entry: Number(rows.find((x) => x.id === "43573010")?.fPosition || 0) / 1000,
    exit:
      Number(
        rows.find((x) => x.id === "1539036744")?.fPosition ??
          segment.durationMs,
      ) / 1000,
  };
}
// Wwise stores static voice volume in dB; runtime RTPCs may change it in game.
export function authoredDb(id, nodes) {
  let db = 0;
  for (const prop of list(nodes[id]?.pProps).flatMap((p) =>
    list(p.AkPropBundle),
  )) {
    if (
      ["Volume", "MakeUpGain"].includes(prop.pID?.label) &&
      Number.isFinite(Number(prop.pValue))
    )
      db += Number(prop.pValue);
  }
  return db;
}
const amplitude = (db) => 10 ** (db / 20);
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
    this.pendingGeneration = 0;
    this.voices = new Set();
    this.buffers = new Map();
    this.inFlight = new Map();
    this.cachedBytes = 0;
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
    this.pendingGeneration++;
    for (const v of this.voices) this.end(v);
    this.current = null;
    this.pending = null;
    this.loopVoice = null;
  }
  cancelPending() {
    this.pendingGeneration++;
    const pending = this.pending;
    if (!pending) return false;
    this.pending = null;
    this.end(pending.voice);
    const old = pending.from;
    if (old && this.voices.has(old) && this.ctx) {
      const now = this.ctx.currentTime;
      old.master.gain.cancelScheduledValues(now);
      old.master.gain.setValueAtTime(1, now);
      old.end = old.originalEnd;
    }
    return true;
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
  async buffer(path) {
    const hit = this.buffers.get(path);
    if (hit) {
      this.buffers.delete(path);
      this.buffers.set(path, hit);
      return hit;
    }
    // Audio a caller decoded ahead of time and is keeping ready.
    const held = this.pinned?.get(path);
    if (held) return held;
    const inflight = this.inFlight.get(path);
    if (inflight) return inflight;
    const task = (async () => {
      const response = await fetch("/data/" + path);
      if (!response.ok) throw Error("Missing audio: " + path);
      const b = await this.ctx.decodeAudioData(await response.arrayBuffer());
      const bytes = b.length * b.numberOfChannels * 4;
      const limit = 300 * 1024 * 1024;
      if (bytes <= limit && !this.buffers.has(path)) {
        while (this.cachedBytes + bytes > limit && this.buffers.size) {
          const [key, oldest] = this.buffers.entries().next().value;
          this.cachedBytes -= oldest.length * oldest.numberOfChannels * 4;
          this.buffers.delete(key);
        }
        this.buffers.set(path, b);
        this.cachedBytes += bytes;
      }
      return b;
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
      faders = new Map();
    // Objects with states or game parameter curves get a gain of their own
    // that gameSync() moves during playback.
    const follow = (id, node) => {
      if (!hasGameSync(id, this.nodes)) return node;
      const gain = ctx.createGain();
      faders.set(
        id,
        new Fader(
          gain.gain,
          amplitude(syncDb(id, this.nodes, this.sync, this.settings)),
        ),
      );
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
      faders,
      inherited,
      meters: new Map(),
      clipGains: new Map(),
      sources: [],
      layers: new Map(),
      end: start + segment.durationMs / 1000 - offset,
      originalEnd: start + segment.durationMs / 1000 - offset,
    };
    for (const c of clips) {
      const buffer = buffers.get(c.path),
        skip = Math.max(0, offset - c.at),
        pos = c.offset + skip;
      // A clip stretched past either end of its recording repeats it.
      const span = Math.min(buffer.duration, c.source || buffer.duration),
        repeats =
          span > 0 &&
          c.source > 0 &&
          (c.offset < -0.001 || c.offset + c.length > c.source + 0.01);
      const startPos = repeats ? ((pos % span) + span) % span : Math.max(0, pos);
      const len = Math.min(
        c.length - skip,
        repeats ? Infinity : buffer.duration - startPos,
        segment.durationMs / 1000 - Math.max(offset, c.at),
      );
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
      const when = start + Math.max(0, c.at - offset);
      const gains = [];
      for (const automation of c.envelopes) {
        const steps = envelope(automation, skip);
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
    await this.activate();
    const buffer = await this.buffer(media.audio);
    if (gen !== this.generation) return;
    const s = this.ctx.createBufferSource(),
      master = this.ctx.createGain();
    s.buffer = buffer;
    s.loop = true;
    s.loopStart = media.loopingInfo.start / media.sampleRate;
    s.loopEnd = media.loopingInfo.end / media.sampleRate;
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
  async change(segment, variants, rule, meter, mix = {}) {
    this.cancelPending();
    if (!this.current || !rule?.supported) return { fallback: true };
    const old = this.current,
      gen = this.generation,
      pGen = ++this.pendingGeneration;
    const key = JSON.stringify([segment.id, variants]);
    const prepared =
      this.last?.key === key
        ? this.last.prepared
        : await this.prepare(segment, variants);
    if (gen !== this.generation || pGen !== this.pendingGeneration)
      return { cancelled: true };
    this.last = { key, prepared };
    if (this.current !== old || !this.voices.has(old))
      return { fallback: true };
    const now = this.ctx.currentTime + 0.05,
      mark = markers(old.segment);
    const entry = markers(segment).entry,
      pre = +rule.b.bPlayPreEntry ? entry : 0;
    let boundary = now + pre;
    if (rule.sync === "ExitMarker")
      boundary = old.start + mark.exit - old.offset;
    if (["NextBeat", "NextBar"].includes(rule.sync)) {
      // A segment keeps its parent's tempo unless it overrides it.
      meter = meterOf(old.id, this.nodes) ?? meter;
      const beat =
        ((60 / Number(meter?.fTempo)) * 4) / Number(meter?.uTimeSigBeatValue);
      const unit =
        beat *
        (rule.sync === "NextBar" ? Number(meter?.uTimeSigNumBeatsBar) : 1);
      if (!(unit > 0)) return { fallback: true, prepared, key };
      const origin = old.start + mark.entry - old.offset;
      boundary = origin + Math.ceil((now + pre - origin) / unit) * unit;
    }
    if (boundary > old.originalEnd && boundary <= old.originalEnd + 0.005)
      boundary = old.originalEnd;
    if (boundary - pre < now - 0.001 || boundary > old.originalEnd)
      return { fallback: true, prepared, key };
    const fadeOut = Number(rule.a.transitionTime) / 1000;
    const cutoff = fadeOut
      ? boundary + fadeOut
      : +rule.a.bPlayPostExit && rule.sync === "ExitMarker"
        ? old.originalEnd
        : boundary;
    if (fadeOut) {
      old.master.gain.setValueAtTime(1, boundary);
      old.master.gain.linearRampToValueAtTime(0, cutoff);
    } else {
      old.master.gain.setValueAtTime(0, cutoff);
    }
    old.end = Math.min(old.originalEnd, cutoff);
    this.last = { key, prepared };
    const next = this.schedule(prepared, boundary - pre, entry - pre, 0, mix);
    const fadeIn = Number(rule.b.transitionTime) / 1000;
    if (fadeIn) {
      next.master.gain.setValueAtTime(0, boundary - pre);
      next.master.gain.setValueAtTime(0, boundary);
      next.master.gain.linearRampToValueAtTime(1, boundary + fadeIn);
    }
    this.pending = { voice: next, from: old, boundary, sync: rule.sync };
    return { queued: true, boundary, sync: rule.sync };
  }
  tick() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (
      this.pending &&
      (now >= this.pending.boundary ||
        (this.pending.from &&
          now >= this.pending.from.end &&
          this.pending.boundary <= this.pending.from.end + 0.01))
    ) {
      this.current = this.pending.voice;
      this.pending = null;
    }
    for (const v of [...this.voices])
      if (v !== this.pending?.voice && now >= v.end) {
        this.end(v);
        if (this.current === v) this.current = null;
      }
  }
  // Applies new state and game parameter values to everything playing, the
  // way Wwise does: each object waits for its state group's sync point, then
  // moves over that group's transition time. Parameters follow at once.
  gameSync(next) {
    const before = this.sync;
    this.sync = next;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const v of this.voices)
      for (const [id, fader] of v.faders ?? []) {
        const change = syncChange(id, this.nodes, before, next, this.settings);
        if (!change) continue;
        const origin = v.start + markers(v.segment).entry - v.offset;
        fader.set(
          amplitude(change.db),
          now,
          syncTime(change.wait, origin, meterOf(v.id, this.nodes), now),
          change.seconds,
        );
      }
  }
  // Layer gain before the user-controlled master. Overlapping clips share
  // a strip, so display the highest active clip gain.
  layerDb(segment, track, take, position, mix) {
    const id = track.id, chain = ancestors(segment.id, this.nodes);
    const voice = this.current;
    let loudest = 0;
    if (voice?.segment === segment) {
      const now = this.ctx.currentTime;
      for (const clip of voice.clipGains.get(id) ?? []) {
        if (now >= clip.start && now < clip.end)
          loudest = Math.max(loudest, clip.gains.reduce((g, p) => g * p.value, 1));
      }
      let gain = (voice.layers.get(id)?.gain.value ?? 0) * voice.master.gain.value;
      for (const key of [id, ...chain]) gain *= voice.faders.get(key)?.at(now) ?? 1;
      return 20 * Math.log10(gain * loudest);
    }
    // With no audio graph, preview the same mix at the transport cursor.
    for (const [index, clip] of track.clips.entries()) {
      if (clip.trackID !== (take ?? track.clips[0]?.trackID) ||
          !(clip.audio || this.media[clip.sourceID]?.audio)) continue;
      const { at, length } = timing(clip);
      if (position < at || position >= at + length) continue;
      let gain = 1;
      for (const a of clipAutomation(this.nodes[id], index))
        gain *= envelope(a, position - at)[0]?.gain ?? 1;
      loudest = Math.max(loudest, gain);
    }
    const inherited = chain.reduce((db, key) => db + authoredDb(key, this.nodes), 0);
    const game = [id, ...chain].reduce(
      (db, key) => db + syncDb(key, this.nodes, this.sync, this.settings), 0,
    );
    return game + 20 * Math.log10(loudest * this.layerGain({ inherited }, id, mix));
  }
  layerGain(voice, id, { levels = {}, mutes = [], solos = [] }) {
    if (mutes.includes(id) || (solos.length && !solos.includes(id))) return 0;
    return amplitude(
      voice.inherited + (levels[id] ?? authoredDb(id, this.nodes)),
    );
  }
  mix(settings = {}, voice = this.current) {
    if (this.loopVoice)
      this.loopVoice.master.gain.value = amplitude(settings.master ?? 0);
    if (!voice) return;
    voice.volume.gain.value = amplitude(settings.master ?? 0);
    for (const [id, gain] of voice.layers)
      gain.gain.value = this.layerGain(voice, id, settings);
  }
}
