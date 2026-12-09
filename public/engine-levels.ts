// What a Player (public/engine.js) plays of a track and how loud: a clip's
// timing and automation as authored, and a layer's level for the mixer's
// strips, read from a sounding voice or, with none, worked out from the same
// clips at the transport cursor. Also the output meters.
import { ancestors, envelope, syncAt, syncDb } from "./wwise.js";
import { takeClips, takeOf } from "./music-logic.js";
import { authoredDb, layerGain } from "./engine-policy.js";
import { FILTERS, clipAutomation, filterAutomation } from "./engine-automation.js";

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

// The clips one sub-track of a track plays (music-logic.js: takeClips), each
// with its timing, its automation and the path of its recording; with
// `streamOf(path, clip)`, also the stream it is read from. Without, nothing
// is asked of a store: what the mixer's strips preview creates no streams.
export function clipParts(track, take, nodes, media, streamOf) {
  const node = nodes[track.id];
  return takeClips(track, take, media).map(({ clip, index, path }) => ({
    ...timing(clip),
    path,
    track: track.id,
    take,
    envelopes: clipAutomation(node, index),
    sweeps: Object.fromEntries(FILTERS.map(([name]) => [name, filterAutomation(node, index, name)])),
    ...(streamOf && { stream: streamOf(path, clip) }),
  }));
}

// A clip's envelope gain `position` seconds into its piece; null where the
// clip does not sound.
export function clipGainAt(c, position) {
  if (position < c.at || position >= c.at + c.length) return null;
  let gain = 1;
  for (const a of c.envelopes) gain *= envelope(a, position - c.at + c.envelopeSkip)[0]?.[1] ?? 1;
  return gain;
}

// The authored volume, in dB, a piece's objects above its tracks give them.
export const inheritedDb = (segmentId, nodes) =>
  ancestors(segmentId, nodes).reduce((sum, id) => sum + authoredDb(id, nodes), 0);

// Layer `id`'s level in sounding voice `voice` at `now`, in dB: what its
// input and the voice's master let through, its game-sync faders unless the
// listener's level overrides them, and the loudest of its clips sounding then
// (overlapping clips share a strip).
export function voiceLayerDb(voice, id, chain, now) {
  let loudest = 0;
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

// Track `track`'s level, in dB, as a voice of `segment` would play it at
// `position` seconds in under `mix`, the game sync `sync` in force at `now`.
export function previewLayerDb({ segment, track, take, position, mix, nodes, media, sync, settings, now }) {
  const id = track.id,
    chain = ancestors(segment.id, nodes);
  let loudest = 0;
  for (const c of clipParts(track, take ?? takeOf(track), nodes, media)) {
    const gain = clipGainAt(c, position);
    if (gain != null) loudest = Math.max(loudest, gain);
  }
  const game = mix?.levels?.[id] != null ? 0 : [id, ...chain].reduce(
    (db, key) => db + syncDb(key, nodes, syncAt(sync, now), settings), 0,
  );
  return game + 20 * Math.log10(loudest * layerGain({ inherited: inheritedDb(segment.id, nodes) }, id, mix, nodes));
}

export function analyser(ctx) {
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
