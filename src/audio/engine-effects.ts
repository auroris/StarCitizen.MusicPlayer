import type { GameSync } from "./wwise.ts";
import type { WwiseObject, GameSyncSettings } from "../../types/catalog.d.ts";
import type { Effect, EffectOptions, EffectParameter, Modulation } from "../../types/player.d.ts";
// The insert effects a Player voice's tracks play through (src/audio/engine.ts),
// as Web Audio nodes: the Wwise Parametric EQ, Gain and Flanger plug-ins.
// Which effects a track plays through is wwise.ts effectSlots(); each track
// gets nodes of its own between its layer's input and its game-sync faders,
// and the tracks of a voice that share an effect (the same slot of the same
// object) share its modulation. Other plug-ins play as if absent.
//
// A builder returns { input, output, params } or null when the effect leaves
// the sound alone: `params` are the AudioParams the game sync moves, each
// { param, value(sync, settings) } for the Player to tune (Player.tune),
// along the effect's game-parameter curves (wwise.ts effectValue).
import { PLUGINS, amplitude, effectCurves, effectValue, list } from "./wwise.ts";

const num = (v: unknown, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

// ── Parametric EQ ────────────────────────────────────────────────────────
// Wwise's band types (AkFilterType) as BiquadFilter types.
export const BAND_TYPES: BiquadFilterType[] = ["lowpass", "highpass", "bandpass", "notch", "lowshelf", "highshelf", "peaking"];
const BOOSTS = new Set(["lowshelf", "highshelf", "peaking"]);
// The plug-in's parameter index of band n's gain and frequency: inferred,
// not documented. The plug-in's property values list gain settings under
// 1, 6 and 11 (they match the bands' own gains), which fits five
// parameters a band (type, gain, frequency, Q, on) in band order; the
// frequency's 5n + 2 follows from that.
export const bandGain = (n: number) => 5 * n + 1;
export const bandFrequency = (n: number) => 5 * n + 2;
// A BiquadFilter for each band that is on, in band order, then the output
// level. Q is Wwise's Q factor; Web Audio takes the low-pass and high-pass
// filters' Q in dB and ignores it on its shelves, whose slope is fixed (a
// departure where a Wwise shelf has another Q). A shelf or peak at 0 dB
// that no curve moves leaves the sound alone and gets no node.
export function eqNodes(ctx: BaseAudioContext, fx: WwiseObject) {
  const p = fx?.AkParameterEQFXParams;
  if (!p) return null;
  const nodes: AudioNode[] = [],
    params: EffectParameter[] = [];
  list(p.Band?.EQModuleParams).forEach((band, n) => {
    const type = BAND_TYPES[band.eFilterType?.value];
    if (band.bOnOff !== 1 || !type) return;
    const gain = num(band.fGain),
      frequency = num(band.fFrequency, 1000),
      q = num(band.fQFactor, 1),
      moves = (index: number) => effectCurves(fx, index).length > 0;
    if (BOOSTS.has(type) && !gain && !moves(bandGain(n))) return;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = type === "lowpass" || type === "highpass" ? 20 * Math.log10(Math.max(q, 1e-3)) : q;
    filter.frequency.value = frequency;
    filter.gain.value = gain;
    if (moves(bandGain(n)))
      params.push({ param: filter.gain, value: (sync: GameSync, settings: GameSyncSettings) => effectValue(fx, bandGain(n), gain, sync, settings) });
    if (moves(bandFrequency(n)))
      params.push({ param: filter.frequency, value: (sync, settings) => effectValue(fx, bandFrequency(n), frequency, sync, settings) });
    nodes.push(filter);
  });
  const output = num(p.fOutputLevel);
  if (output) {
    const level = ctx.createGain();
    level.gain.value = amplitude(output);
    nodes.push(level);
  }
  return series(nodes, params);
}

// ── Gain ─────────────────────────────────────────────────────────────────
// The full-band gain, in dB (the master bus's Gain effect holds 0 there,
// which as a linear factor would mute the game). The LFE gain has no
// channel to act on in the player's stereo, and the effect's curves (the
// game's volume options) are not followed.
export function gainNodes(ctx: BaseAudioContext, fx: WwiseObject) {
  const db = num(fx?.AkGainFXParams?.fFullbandGain);
  if (!fx?.AkGainFXParams || !db) return null;
  const node = ctx.createGain();
  node.gain.value = amplitude(db);
  return { input: node, output: node, params: [] };
}

// ── Flanger ──────────────────────────────────────────────────────────────
// Wwise's Flanger is a universal comb, its delay swept by an LFO:
//   h[n] = x[n] + feedback · h[n - D],  y[n] = dry · h[n] + feedforward · h[n - D]
// mixed with the input by the wet/dry mix, then the output level. Web Audio
// clamps a delay inside a feedback cycle to a render quantum (128 frames,
// 2.7 ms), far above the game's 0.2 ms, so the feedback is unrolled
// instead: y is a sum of taps of the input, tap k delayed k · D with weight
//   c0 = dry,  ck = dry · feedback^k + feedforward · feedback^(k - 1),
// each a DelayNode outside any cycle, which the LFO sweeps (tap k by k
// times as much). Taps stop once their weight falls under TAP_FLOOR, at
// MAX_TAPS at most. This is plain nodes, the same in every context, the
// offline renders' included. Where it departs from Wwise:
// - the feedback's echoes past the last tap are dropped (under -40 dB for
//   the game's feedback 0.6), and a swept tap k is delayed k · D(t) rather
//   than by the sum of D over its k passes: the same for the game's
//   0.002 Hz LFO;
// - the delay swings about the set delay time by the modulation depth,
//   D(t) = delay · (1 + depth · lfo(t)): Wwise's exact sweep is not
//   documented;
// - every LFO waveform plays as a sine, its smoothing and pulse width are
//   ignored, and all channels share one phase, the phase offset: per-channel
//   phases (the phase mode and spread) are not applied (the game's flanger
//   has a spread of 0). The LFO starts with the voice;
// - the wet/dry mix crossfades linearly, input · (1 - mix) + y · mix, and
//   nothing normalises the comb's gain (5, +14 dB, at low frequencies for
//   the game's settings);
// - DelayNode interpolates fractional delays linearly; centre and LFE
//   channels, which the player's stereo lacks, are not concerned.
const TAP_FLOOR = 0.01,
  MAX_TAPS = 16;
// The wet/dry mix's plug-in parameter index: inferred. The game's flanger
// lists 60, its wet/dry mix, under property 1 and has its one curve there.
export const FLANGER_MIX = 1;
// The comb's tap weights, from tap 0 (no delay) on.
export function flangerTaps(dry: number, feedforward: number, feedback: number) {
  const taps = [dry];
  for (let k = 1; k <= MAX_TAPS; k++) {
    const c = dry * feedback ** k + feedforward * feedback ** (k - 1);
    if (Math.abs(c) < TAP_FLOOR && Math.abs(feedback) ** (k - 1) < TAP_FLOOR) break;
    taps.push(c);
  }
  return taps;
}
// The settings the nodes are built from: delay and swing in seconds, the
// LFO's frequency (Hz) and phase (radians), mix 0 to 1.
export function flangerSettings(fx: WwiseObject) {
  const p = fx?.AkFlangerFXParams;
  if (!p) return null;
  const delay = Math.max(0, num(p["NonRTPC.fDelayTime"])) / 1000,
    lfo = p["NonRTPC.bEnableLFO"] !== 0 && num(p["RTPC.modParams.lfoParams.fFrequency"]) > 0;
  return {
    delay,
    swing: lfo ? (delay * Math.min(100, Math.max(0, num(p["RTPC.fModDepth"])))) / 100 : 0,
    frequency: num(p["RTPC.modParams.lfoParams.fFrequency"]),
    phase: (num(p["RTPC.modParams.phaseParams.fPhaseOffset"]) * Math.PI) / 180,
    taps: flangerTaps(num(p["RTPC.fDryLevel"], 1), num(p["RTPC.fFfwdLevel"], 1), num(p["RTPC.fFbackLevel"])),
    mix: num(p["RTPC.fWetDryMix"], 100),
    output: num(p["RTPC.fOutputLevel"]),
  };
}
// The wet/dry mix as the game has it: its setting and its curve (the game's
// adds about 53 points when propagation_pressurePhysicalAudible falls to 0,
// in vacuum), held to 0 to 100 %, as 0 to 1.
export const flangerMix = (fx: WwiseObject, base: number, sync: GameSync, settings: GameSyncSettings) =>
  Math.min(100, Math.max(0, effectValue(fx, FLANGER_MIX, base, sync, settings))) / 100;
// The LFO of a voice's flanger and its swing of each tap's delay: one sine
// from `start` (stopped at `end`, and by the Player when the voice ends),
// shared by every track of the voice that plays through the same flanger.
export function flangerLfo(ctx: BaseAudioContext, s: NonNullable<ReturnType<typeof flangerSettings>>, taps: number[], start: number, end: number) {
  const lfo = ctx.createOscillator();
  // sin(wt + phase) = sin(phase) cos(wt) + cos(phase) sin(wt), unscaled.
  lfo.setPeriodicWave(ctx.createPeriodicWave([0, Math.sin(s.phase)], [0, Math.cos(s.phase)], { disableNormalization: true }));
  lfo.frequency.value = s.frequency;
  // Tap 0 has no delay to swing.
  const swings = taps.map((_, k) => {
    if (!k) return null;
    const g = ctx.createGain();
    g.gain.value = k * s.swing;
    lfo.connect(g);
    return g;
  });
  lfo.start(start);
  if (Number.isFinite(end)) lfo.stop(end);
  return { sources: [lfo], swings };
}
// One track's flanger. `shared(make)` gives the voice's LFO for this
// effect, made by make() the first time.
export function flangerNodes(ctx: BaseAudioContext, fx: WwiseObject, shared: (make: () => Modulation) => Modulation = (make) => make(), start = 0, end = Infinity) {
  const s = flangerSettings(fx);
  if (!s) return null;
  const input = ctx.createGain(),
    dry = ctx.createGain(),
    wet = ctx.createGain(),
    comb = ctx.createGain(),
    output = ctx.createGain();
  const lfo = s.swing > 0 ? shared(() => flangerLfo(ctx, s, s.taps, start, end)) : null;
  s.taps.forEach((c, k) => {
    const weight = ctx.createGain();
    weight.gain.value = c;
    if (k === 0) input.connect(weight);
    else {
      const delay = ctx.createDelay(Math.max(0.001, k * (s.delay + s.swing) * 1.01));
      delay.delayTime.value = k * s.delay;
      lfo?.swings[k]?.connect(delay.delayTime);
      input.connect(delay).connect(weight);
    }
    weight.connect(comb);
  });
  input.connect(dry).connect(output);
  comb.connect(wet).connect(output);
  const mix = (sync: GameSync, settings: GameSyncSettings) => flangerMix(fx, s.mix, sync, settings);
  dry.gain.value = 1 - s.mix / 100;
  wet.gain.value = s.mix / 100;
  output.gain.value = amplitude(s.output);
  return {
    input,
    output,
    params: [
      { param: dry.gain, value: (sync: GameSync, settings: GameSyncSettings) => 1 - mix(sync, settings) },
      { param: wet.gain, value: mix },
    ],
  };
}

// ── Chains ───────────────────────────────────────────────────────────────
// Nodes in series, as one effect.
function series(nodes: AudioNode[], params: EffectParameter[]) {
  if (!nodes.length) return null;
  for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]);
  return { input: nodes[0], output: nodes.at(-1)!, params };
}
// One effect's nodes: `e` is { key, fx } (key names the slot, for sharing
// modulation); null for a plug-in the player does not emulate.
export function effectNodes(ctx: BaseAudioContext, e: Effect, { shared, start, end }: EffectOptions = {}) {
  switch (e.fx?.fxID?.value) {
    case PLUGINS.eq:
      return eqNodes(ctx, e.fx);
    case PLUGINS.gain:
      return gainNodes(ctx, e.fx);
    case PLUGINS.flanger:
      return flangerNodes(ctx, e.fx, shared && ((make) => shared(e.key, make)), start, end);
  }
  return null;
}
// A track's effects in slot order, as one chain { input, output, params };
// null when none of them makes a node.
export function effectChain(ctx: BaseAudioContext, effects: Effect[], options: EffectOptions) {
  const built = effects.map((e) => effectNodes(ctx, e, options)).filter((effect) => effect != null);
  if (!built.length) return null;
  for (let i = 1; i < built.length; i++) built[i - 1].output.connect(built[i].input);
  return { input: built[0].input, output: built.at(-1)!.output, params: built.flatMap((b) => b.params) };
}
