// Folding a recording of more than two channels to stereo as Wwise does
// (Wwise Help, "Downmix tables"): AC-3 gains, no normalization, and the LFE
// dropped, as an output without one drops it. Web Audio's own downmix agrees
// for 5.1 only; for quad it differs and for most other layouts it keeps the
// first two channels and loses the rest.
//
// A recording's channels come in the order of its channel mask's bits, low
// to high (the WAVE order); the mask is Wwise's (AkSpeakerConfig.h).
const H = Math.SQRT1_2;
const GAINS = new Map([
  [0x1, [1, 0]], // front left
  [0x2, [0, 1]], // front right
  [0x4, [H, H]], // front centre
  [0x8, [0, 0]], // LFE
  [0x10, [H, 0]], // back left
  [0x20, [0, H]], // back right
  [0x200, [H, 0]], // side left
  [0x400, [0, H]], // side right
  [0x800, [H, H]], // top
  [0x1000, [H, 0]], // height front left
  [0x2000, [0.5, 0.5]], // height front centre
  [0x4000, [0, H]], // height front right
  [0x8000, [0.5, 0]], // height back left
  [0x20000, [0, 0.5]], // height back right
]);

// Each channel's [left, right] gain, in channel order, for a recording of
// `channels` channels with `mask`; null when it is not to be folded here:
// two channels or fewer, or a mask that is missing, names a speaker the table
// has not got (back centre, height back centre), or does not name as many
// speakers as there are channels.
export function stereoGains(mask: number | undefined, channels: number) {
  if (!(channels > 2) || !Number.isInteger(mask) || mask == null || mask <= 0) return null;
  const gains = [];
  for (let bit = 1; bit <= mask && bit > 0; bit *= 2) {
    if (!(mask & bit)) continue;
    const g = GAINS.get(bit);
    if (!g) return null;
    gains.push(g);
  }
  return gains.length === channels ? gains : null;
}

// `frames` frames of `gains.length` channels, each scaled by `scale`, added
// into [left, right] (silent to begin with, as a new buffer is). `at(c, i)`
// is channel c's sample i.
function fold(at: (channel: number, frame: number) => number, gains: number[][], frames: number, scale: number, [left, right]: Float32Array[]) {
  gains.forEach(([l, r], c) => {
    const sl = l * scale,
      sr = r * scale;
    for (let i = 0; i < frames; i++) {
      const v = at(c, i);
      if (sl) left[i] += v * sl;
      if (sr) right[i] += v * sr;
    }
  });
  return [left, right];
}

// Interleaved samples (16-bit, say, with `scale` 1 / 32768) to [left, right].
export function foldInterleaved(samples: Int16Array, gains: number[][], frames: number, scale = 1, out = [new Float32Array(frames), new Float32Array(frames)]) {
  const n = gains.length;
  return fold((c, i) => samples[i * n + c], gains, frames, scale, out);
}

// One array per channel to [left, right].
export function foldPlanes(planes: Float32Array[], gains: number[][], out = [new Float32Array(planes[0].length), new Float32Array(planes[0].length)]) {
  return fold((c, i) => planes[c][i], gains, planes[0].length, 1, out);
}
