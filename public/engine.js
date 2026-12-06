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
    this.voices = new Set();
    this.buffers = new Map();
  }
  async activate() {
    this.ctx ??= new AudioContext();
    await this.ctx.resume();
  }
  stop() {
    this.generation++;
    for (const v of this.voices) this.end(v);
    this.current = null;
    this.pending = null;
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
    if (this.buffers.has(path)) return this.buffers.get(path);
    const response = await fetch("/data/" + path);
    if (!response.ok) throw Error("Missing audio: " + path);
    const b = await this.ctx.decodeAudioData(await response.arrayBuffer());
    this.buffers.set(path, b);
    while (this.buffers.size > 6)
      this.buffers.delete(this.buffers.keys().next().value);
    return b;
  }
  async prepare(segment, variants) {
    const clips = [];
    for (const t of segment.tracks) {
      const sub = variants[t.id] ?? t.clips[0]?.trackID;
      for (const c of t.clips.filter((c) => c.trackID === sub)) {
        const path = c.audio || this.media[c.sourceID]?.audio;
        if (path) {
          const envelopes = list(
            this.nodes[t.id]?.pItems?.AkClipAutomation,
          ).filter((a) => Number(a.uClipIndex) === t.clips.indexOf(c));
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
  schedule(prepared, start, offset = 0, fade = 0) {
    const { segment, clips, buffers } = prepared,
      ctx = this.ctx,
      master = ctx.createGain();
    if (!this.output) {
      this.output = ctx.createGain();
      this.output.channelCount = 2;
      this.output.channelCountMode = "explicit";
      this.output.connect(ctx.destination);
      if (ctx instanceof AudioContext) {
        const splitter = ctx.createChannelSplitter(2);
        this.output.connect(splitter);
        this.stereo = [analyser(ctx), analyser(ctx)];
        this.stereo.forEach((m, i) => splitter.connect(m.node, i));
      }
    }
    master.connect(this.output);
    master.gain.setValueAtTime(fade ? 0 : 1, start);
    if (fade) master.gain.linearRampToValueAtTime(1, start + fade);
    const v = {
      id: segment.id,
      segment,
      start,
      offset,
      master,
      prepared,
      meters: new Map(),
      sources: [],
      layers: new Map(),
      end: start + segment.durationMs / 1000 - offset,
    };
    for (const c of clips) {
      const buffer = buffers.get(c.path),
        skip = Math.max(0, offset - c.at),
        pos = c.offset + skip;
      const len = Math.min(
        c.length - skip,
        buffer.duration - pos,
        segment.durationMs / 1000 - Math.max(offset, c.at),
      );
      if (len <= 0 || pos < 0) continue;
      if (!v.layers.has(c.track)) {
        const gain = ctx.createGain();
        gain.connect(master);
        gain.gain.value = amplitude(authoredDb(c.track, this.nodes));
        if (this.stereo) {
          const m = analyser(ctx);
          gain.connect(m.node);
          v.meters.set(c.track, m);
        }
        v.layers.set(c.track, gain);
      }
      const s = ctx.createBufferSource();
      s.buffer = buffer;
      const inherited = ancestors(segment.id, this.nodes).reduce(
        (sum, id) => sum + authoredDb(id, this.nodes),
        0,
      );
      let tail = s;
      if (inherited) {
        const trim = ctx.createGain();
        trim.gain.value = amplitude(inherited);
        tail = tail.connect(trim);
      }
      const when = start + Math.max(0, c.at - offset);
      for (const automation of c.envelopes) {
        const type = automation.eAutoType?.label;
        if (!["Volume", "FadeIn", "FadeOut"].includes(type)) continue;
        const points = list(automation.pArrayGraphPoints?.AkRTPCGraphPoint);
        if (!points.length) continue;
        const envelope = ctx.createGain(),
          param = envelope.gain;
        const level = (p) =>
          Math.max(0, Number(p.To) + (type === "Volume" ? 1 : 0));
        let previous = points[0];
        param.setValueAtTime(level(previous), when);
        for (const point of points.slice(1)) {
          const t = Number(point.From) - skip,
            prev = Number(previous.From) - skip;
          if (t <= 0) param.setValueAtTime(level(point), when);
          else {
            if (prev > 0) param.setValueAtTime(level(previous), when + prev);
            else if (previous.Interp?.label !== "Constant" && prev < 0)
              param.setValueAtTime(
                level(previous) +
                  ((level(point) - level(previous)) * -prev) / (t - prev),
                when,
              );
            if (previous.Interp?.label === "Constant")
              param.setValueAtTime(level(point), when + t);
            else param.linearRampToValueAtTime(level(point), when + t);
          }
          previous = point;
        }
        tail = tail.connect(envelope);
      }
      tail.connect(v.layers.get(c.track));
      s.start(start + Math.max(0, c.at - offset), pos, len);
      v.sources.push(s);
    }
    this.voices.add(v);
    return v;
  }
  async play(segment, variants = {}, offset = 0) {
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
      );
  }
  async loop(id) {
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
    s.connect(master).connect(this.ctx.destination);
    s.start();
    this.voices.add({ sources: [s], master, layers: new Map(), end: Infinity });
  }
  async change(segment, variants, rule, meter) {
    if (!this.current || this.pending || !rule?.supported)
      throw Error("This transition is unavailable.");
    const old = this.current,
      gen = this.generation;
    const prepared = await this.prepare(segment, variants);
    if (gen !== this.generation || this.current !== old || this.pending) return;
    const now = this.ctx.currentTime + 0.05,
      mark = markers(old.segment);
    const entry = markers(segment).entry,
      pre = +rule.b.bPlayPreEntry ? entry : 0;
    let boundary = now + pre;
    if (rule.sync === "ExitMarker")
      boundary = old.start + mark.exit - old.offset;
    if (["NextBeat", "NextBar"].includes(rule.sync)) {
      const beat =
        ((60 / Number(meter?.fTempo)) * 4) / Number(meter?.uTimeSigBeatValue);
      const unit =
        beat *
        (rule.sync === "NextBar" ? Number(meter?.uTimeSigNumBeatsBar) : 1);
      if (!(unit > 0)) throw Error("Tempo is unavailable for this transition.");
      const origin = old.start + mark.entry - old.offset;
      boundary = origin + Math.ceil((now + pre - origin) / unit) * unit;
    }
    if (boundary - pre < now - 0.001 || boundary > old.end + 0.001)
      throw Error(
        "The transition window has passed. Restart this cue to try again.",
      );
    const fadeOut = Number(rule.a.transitionTime) / 1000;
    const cutoff = fadeOut
      ? boundary + fadeOut
      : +rule.a.bPlayPostExit && rule.sync === "ExitMarker"
        ? old.end
        : boundary;
    if (fadeOut) {
      old.master.gain.setValueAtTime(1, boundary);
      old.master.gain.linearRampToValueAtTime(0, cutoff);
    }
    for (const s of old.sources) s.stop(cutoff);
    old.end = Math.min(old.end, cutoff);
    const next = this.schedule(prepared, boundary - pre, entry - pre, 0);
    const fadeIn = Number(rule.b.transitionTime) / 1000;
    if (fadeIn) {
      next.master.gain.setValueAtTime(0, boundary - pre);
      next.master.gain.setValueAtTime(0, boundary);
      next.master.gain.linearRampToValueAtTime(1, boundary + fadeIn);
    }
    this.pending = { voice: next, boundary };
  }
  tick() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.pending && now >= this.pending.boundary) {
      this.current = this.pending.voice;
      this.pending = null;
    }
    for (const v of this.voices)
      if (now >= v.end) {
        this.end(v);
        if (this.current === v) this.current = null;
      }
  }
  mix(
    { levels = {}, master = 0, mutes = [], solos = [] } = {},
    voice = this.current,
  ) {
    if (this.output) this.output.gain.value = amplitude(master);
    if (!voice) return;
    for (const [id, g] of voice.layers) {
      const audible =
        !mutes.includes(id) && (!solos.length || solos.includes(id));
      g.gain.value = audible
        ? amplitude(levels[id] ?? authoredDb(id, this.nodes))
        : 0;
    }
  }
}
