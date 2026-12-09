// @ts-check
// Wwise runtime maths shared by the player, the exporter and the tests.
// Curve shapes and RTPC scaling follow bnnm's wwiser research; the value
// ranges were checked against a v154 Star Citizen catalog.
import defaults from "./music-engine-defaults.json" with { type: "json" };
/** @import { Enum, FxParams, GameSyncSettings, GraphPoint, Id, MeterInfo, OneOrMany, PropBundles, RtpcCurve, Segment, StateEntry, WwiseObject, ClipAutomation } from "../types/catalog.js" */

/** The catalog's objects by id. @typedef {Record<Id, WwiseObject>} Nodes */
/** A property's names in Wwise, whose values add up (PROPERTIES). @typedef {string | string[]} Names */
/**
 * A game parameter moving over time (see glideValue): along `curve`, or by
 * filtering over time when `filter` is set.
 * @typedef {{ from: number, to: number, start: number, end: number, curve?: string, filter?: true }} Glide
 */
/**
 * The game sync the player has set: the state or switch of each group, each
 * game parameter's value, and the parameters still gliding to theirs.
 * @typedef {{ groups?: Record<Id, Id>, parameters?: Record<Id, number>, glides?: Record<Id, Glide> }} GameSync
 */
/** A graph point as the player uses it. @typedef {{ x: number, y: number, shape: string }} Point */
/** [seconds, value, jump]: see writePoints. @typedef {[number, number, boolean]} ParamPoint */

/** @template T @param {OneOrMany<T> | null | undefined} x @returns {T[]} */
export const list = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
/** @param {number} db */
export const amplitude = (db) => 10 ** (db / 20);
export const NONE = "748895195"; // FNV-1 of "none": a state group with no state set
const BUNDLE = "AkPropBundle<float,unsigned short>";
// The object properties the player follows, each by the names Wwise stores
// it under (several names add up): volume in dB, the low-pass and high-pass
// filters 0 to 100. A parameter curve on any of them is a game control
// (syncControls); following another property starts with naming it here.
export const PROPERTIES = {
  volume: ["Volume", "MakeUpGain"],
  LPF: ["LPF"],
  HPF: ["HPF"],
};
const VOLUME = PROPERTIES.volume;

/** @type {Record<string, (t: number) => number>} */
const shapes = {
  Log3: (t) => 1 - (1 - t) ** 3,
  Sine: (t) => Math.sin((Math.PI / 2) * t),
  Log1: (t) => (t * (3 - t)) / 2,
  InvSCurve: (t) =>
    t <= 0.5 ? Math.sin(Math.PI * t) / 2 : 1 - Math.sin(Math.PI * (1 - t)) / 2,
  SCurve: (t) => (1 - Math.cos(Math.PI * t)) / 2,
  Exp1: (t) => (t * (t + 1)) / 2,
  SineRecip: (t) => 1 - Math.cos((Math.PI / 2) * t),
  Exp3: (t) => t ** 3,
};
// Position 0..1 between two graph points to the fraction of the way from the
// first value to the second. A point's shape describes the span that follows it.
/** @param {string} name @param {number} t */
export function shape(name, t) {
  return (shapes[name] ?? ((x) => x))(Math.min(1, Math.max(0, t)));
}
// The value `u` (0..1) of the way from `from` to `to` along `curve`:
// shape(curve, u) of the difference, rising or falling alike (Wwise does not
// mirror a curve that falls). Every curve the player applies goes through
// here; `by` stands in for shape() where a caller passes its own.
/** @param {number} from @param {number} to @param {string} curve @param {number} u */
export function interpolate(from, to, curve, u, by = shape) {
  return from + (to - from) * by(curve, u);
}
/** @param {OneOrMany<GraphPoint> | undefined} points @returns {Point[]} */
function graph(points) {
  return list(points).map((p) => ({
    x: Number(p.From),
    y: Number(p.To),
    shape: p.Interp?.label ?? "Linear",
  }));
}
// A graph's value at parameter value `x` (not engine gain breakpoints:
// those are music-engine-envelope.js's valueAt).
/** @param {Point[]} points @param {number} x */
function graphValue(points, x) {
  if (!points.length) return 0;
  if (x <= points[0].x) return points[0].y;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    if (x > b.x) continue;
    if (a.shape === "Constant" || b.x === a.x) return x < b.x ? a.y : b.y;
    return interpolate(a.y, b.y, a.shape, (x - a.x) / (b.x - a.x));
  }
  return points[points.length - 1].y;
}
/** @param {OneOrMany<GraphPoint> | undefined} points @param {number} x */
export const evaluate = (points, x) => graphValue(graph(points), x);

// What a game-parameter curve gives its property at parameter value `x`, in
// the property's own unit. A "dB" scaled curve stores gain - 1, so -1 is
// silence and 0 leaves the level alone; other curves store the value itself.
/** @param {RtpcCurve} curve @param {number} x */
export function curveValue(curve, x) {
  const v = evaluate(curve.pRTPCMgr?.AkRTPCGraphPoint, x);
  if (curve.eScaling?.label !== "dB") return v;
  return v <= -1 ? -96.3 : 20 * Math.log10(1 + Math.min(1, v));
}
export const curveDb = curveValue;

// Clip automation as gain points [seconds, gain, jump] (see writePoints),
// from where playback enters the clip. Volume points use the same gain - 1
// storage as dB curves; fades store gain directly. Curved spans become short
// linear pieces.
/** @param {ClipAutomation} automation @returns {ParamPoint[]} */
export function envelope(automation, skip = 0, pieces = 16) {
  const offset = automation.eAutoType?.label === "Volume" ? 1 : 0;
  const points = graph(automation.pArrayGraphPoints?.AkRTPCGraphPoint).map(
    (p) => ({ ...p, y: Math.max(0, p.y + offset) }),
  );
  if (!points.length) return [];
  /** @type {ParamPoint[]} */
  const steps = [[0, graphValue(points, skip), true]];
  if (points[0].x > skip) steps.push([points[0].x - skip, points[0].y, true]);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    if (b.x <= skip) continue;
    if (a.shape === "Constant" || b.x === a.x) {
      steps.push([b.x - skip, b.y, true]);
      continue;
    }
    const from = Math.max(a.x, skip),
      count = a.shape === "Linear" ? 1 : pieces;
    for (let k = 1; k <= count; k++) {
      const x = k === count ? b.x : from + ((b.x - from) * k) / count;
      steps.push([x - skip, graphValue(points, x), false]);
    }
  }
  return steps;
}

/** `id` and the objects above it, nearest first.
 * @param {Id | undefined} id @param {Nodes} nodes @returns {Id[]} */
export function ancestors(id, nodes) {
  /** @type {Id[]} */
  const result = [];
  while (id && Object.hasOwn(nodes, id) && nodes[id] && !result.includes(id)) {
    result.push(id);
    id = nodes[id].parent?.[0];
  }
  return result;
}
// ── Object properties ────────────────────────────────────────────────────
// Wwise keeps a property of an object in three places: its own setting
// (pProps), offsets for the states the object is in (pStateChunks) and
// game-parameter curves (pRTPCMgr), each under the property's name. A
// property here is a name or a list of names whose values add up
// (PROPERTIES). The volume and filter functions below are this read for
// their names.
/** @param {WwiseObject | undefined} node */
const stateChunks = (node) => list(node?.pStateChunks?.AkStateGroupChunk);
// The ids of the properties followed, as bank version 154 numbers them
// (AkPropID). All three places number a property the same way: the game's
// own data shows it (a curve on id 1 runs over ±4800 cents and is driven by a
// parameter named Pitch; curves on 2 and 3 accumulate as filters, 0 to 100).
// An index made before the extractor knew that labels a curve's or a
// state's 2 "Pitch" and 3 "LPF", by the numbering of older banks, so a
// property is known by its id wherever one was stored, and by its label only
// where there is none.
/** @type {Record<string, string>} */
const PROPERTY_IDS = { 0: "Volume", 1: "Pitch", 2: "LPF", 3: "HPF", 5: "MakeUpGain" };
/** @param {Enum | undefined} e */
export const propertyName = (e) => (e?.value == null ? e?.label : (PROPERTY_IDS[e.value] ?? ""));
/** @param {Names} names @param {Enum | undefined} e */
const isNamed = (names, e) => list(names).includes(/** @type {string} */ (propertyName(e)));
/** @param {PropBundles | undefined} bundles @param {Names} names */
const named = (bundles, names) =>
  list(bundles)
    .flatMap((b) => list(b.AkPropBundle))
    .filter((p) => isNamed(names, p.pID));
// A bundle's values of the property, added up; what is not a number counts 0.
/** @param {PropBundles | undefined} bundles @param {Names} names */
function bundleValue(bundles, names) {
  let value = 0;
  for (const p of named(bundles, names)) {
    const v = Number(p.pValue);
    if (Number.isFinite(v)) value += v;
  }
  return value;
}
/** @param {StateEntry} state @param {Names} names */
const stateValue = (state, names) => bundleValue(state[BUNDLE]?.pProps, names);
// An object's game-parameter curves for the property.
/** @param {WwiseObject | undefined} node @param {Names} names */
export const propertyCurves = (node, names) =>
  list(node?.pRTPCMgr)
    .flatMap((block) => list(block.RTPC))
    .filter(
      (c) =>
        c.rtpcType?.label === "GameParameter" &&
        isNamed(names, c.ParamID),
    );
const PARTS = ["own", "states", "parameters"];
// A property of object `id` as the game has it under `sync`: what the object
// is set to ("own"), the offsets of the states it is in ("states") and its
// game-parameter curves at the parameters' values ("parameters"), added up
// in that order; `parts` picks which of them count. A Randomizer's range is
// not among them: it is drawn per play (randomOffsets).
/**
 * @param {Id} id @param {Nodes} nodes @param {Names} names
 * @param {{ sync?: GameSync | null, settings?: GameSyncSettings | null, parts?: string[] }} [options]
 */
export function propertyValue(id, nodes, names, { sync, settings, parts = PARTS } = {}) {
  const node = nodes[id];
  let value = parts.includes("own") ? bundleValue(node?.pProps, names) : 0;
  if (parts.includes("states"))
    for (const chunk of stateChunks(node)) {
      const current = sync?.groups?.[chunk.ulStateGroupID] ?? NONE;
      for (const state of list(chunk.pStates?.AkState))
        if (state.ulStateID === current) value += stateValue(state, names);
    }
  if (parts.includes("parameters"))
    for (const curve of propertyCurves(node, names))
      value += curveValue(curve, parameterValue(curve.RTPCID, sync, settings));
  return value;
}
// What of a property an object has at all: { set, moves, random? }: a value
// of its own other than 0, states or curves that move it with the game sync,
// and (only when it has one) a Randomizer (propertyRanges).
/** @param {Id} id @param {Nodes} nodes @param {Names} names */
export function propertyUse(id, nodes, names) {
  const node = nodes[id],
    has = (/** @type {PropBundles | undefined} */ bundles) => named(bundles, names).some((p) => Number(p.pValue));
  const moves =
    propertyCurves(node, names).length > 0 ||
    stateChunks(node).some((chunk) => list(chunk.pStates?.AkState).some((state) => has(state[BUNDLE]?.pProps)));
  const random = propertyRanges(id, nodes, names).some((r) => r.min || r.max);
  return { set: has(node?.pProps), moves, ...(random && { random }) };
}

// ── Randomizers ──────────────────────────────────────────────────────────
// An object's own setting may carry a Randomizer: a second entry of the
// property in pProps with `min` and `max` offsets instead of a `pValue`.
// It is no part of what the object is set to (propertyValue reads that):
// each time the object plays, Wwise draws an offset between the two, for the
// object and for each of its ascendants that has one, and adds their sum to
// the property's final value, whatever its own setting, states and curves
// make it ("Enhancing playback by randomizing property values"). Filters add
// up here as everything else does.
/** @param {Id} id @param {Nodes} nodes @param {Names} names */
export const propertyRanges = (id, nodes, names) =>
  named(nodes[id]?.pProps, names)
    .filter((p) => p.min != null || p.max != null)
    .map((p) => ({ min: Number(p.min) || 0, max: Number(p.max) || 0 }));
// One play's draws for objects `ids` (a track and the objects above it):
// { id: { volume, LPF, HPF } } for each property of PROPERTIES an object has
// a range of. `random(key)` gives a number in [0, 1) for each range, keyed by
// object, property and range ("id|LPF|0"), so a caller can make the same
// draws again. The documentation does not say how an offset is spread
// between min and max: a uniform draw is assumed.
/**
 * @param {Iterable<Id>} ids @param {Nodes} nodes
 * @param {(key: string) => number} [random]
 * @returns {Record<Id, Record<string, number>>}
 */
export function randomOffsets(ids, nodes, random = Math.random) {
  /** @type {Record<Id, Record<string, number>>} */
  const offsets = {};
  for (const id of new Set(ids))
    for (const [property, names] of Object.entries(PROPERTIES)) {
      const ranges = propertyRanges(id, nodes, names);
      if (!ranges.length) continue;
      (offsets[id] ??= {})[property] = ranges.reduce(
        (sum, { min, max }, i) => sum + min + (max - min) * random(id + "|" + property + "|" + i),
        0,
      );
    }
  return offsets;
}
// The sum of the draws of `ids` for one property.
/** @param {Record<Id, Record<string, number>> | null | undefined} offsets @param {Id[]} ids @param {string} property */
export const offsetSum = (offsets, ids, property) =>
  ids.reduce((sum, id) => sum + (offsets?.[id]?.[property] ?? 0), 0);

// A filter property of one object, "LPF" or "HPF" (0 to 100, and offsets to
// it), as the game has it now, and whether the object has one at all (a
// Randomizer's draw is the player's to add: randomOffsets).
/** @param {Id} id @param {Nodes} nodes @param {GameSync | null | undefined} sync @param {GameSyncSettings | null | undefined} settings @param {Names} name */
export const filterValue = (id, nodes, sync, settings, name) => propertyValue(id, nodes, name, { sync, settings });
/** @param {Id} id @param {Nodes} nodes @param {Names} name */
export const filterUse = (id, nodes, name) => propertyUse(id, nodes, name);
// The cutoff frequency (Hz) of a Wwise low-pass or high-pass filter value,
// 0 to 100, by the curve of Audiokinetic's table of them ("Associating
// low-pass and high-pass filter values with their corresponding cutoff
// frequencies"): a low-pass falls in a line from 20 kHz to 7 kHz at 30, then
// by 9 % a step (1249 Hz at 50, 17 Hz at 100); a high-pass value v cuts
// where the low-pass value 100 - v does (94 Hz at 20, 7 kHz at 70).
/** @param {string} name @param {number | string} value */
export function cutoffHz(name, value) {
  const x = Math.min(100, Math.max(0, Number(value) || 0)),
    v = name === "HPF" ? 100 - x : x;
  return v <= 30 ? 20000 - (13000 / 30) * v : 7000 / 1.09 ** (v - 30);
}
/** @param {Id} id @param {GameSync | null | undefined} sync @param {GameSyncSettings | null | undefined} settings @returns {number} */
export function parameterValue(id, sync, settings) {
  const value = sync?.parameters?.[id];
  if (value != null) return value;
  const override = /** @type {Record<string, number>} */ (defaults.parameters)[/** @type {string} */ (settings?.names?.[id])];
  return Number.isFinite(override) ? override : settings?.parameters?.[id] ?? 0;
}
// Engine time is measured in samples and Library audio time in seconds.
/**
 * @param {import("../types/catalog.js").ParameterRamp | undefined} ramp
 * @param {number} from @param {number} to @param {number} start @param {number} [samplesPerSecond]
 * @returns {Glide | null}
 */
export function authoredGlide(ramp, from, to, start, samplesPerSecond) {
  if (!ramp) return null;
  const rate = to > from ? ramp.up : ramp.down;
  if (!(rate > 0) || from === to) return null;
  const filter = ramp.type === "FilteringOverTime";
  if (!filter && ramp.type !== "SlewRate") return null;
  const seconds = filter ? rate : Math.abs(to - from) / rate;
  const duration = samplesPerSecond
    ? Math.max(1, (filter ? Math.round : Math.ceil)(seconds * samplesPerSecond))
    : seconds;
  return { from, to, start, end: start + duration, ...(filter ? { filter: /** @type {const} */ (true) } : { curve: "Linear" }) };
}

// A Library edit can reverse a moving parameter while other glides carry on.
/**
 * @param {GameSync & { parameters: Record<Id, number> }} before
 * @param {GameSync & { parameters: Record<Id, number> }} next
 * @param {GameSyncSettings} settings @param {number} now
 */
export function withParameterGlides(before, next, settings, now) {
  const actual = syncAt(before, now);
  /** @type {Record<Id, Glide>} */
  const glides = {};
  const ids = new Set([...Object.keys(before.parameters), ...Object.keys(next.parameters), ...Object.keys(before.glides ?? {})]);
  for (const id of ids) {
    const to = parameterValue(id, next, settings);
    if (to === parameterValue(id, before, settings)) {
      const glide = before.glides?.[id];
      if (glide && glide.end > now) glides[id] = glide;
    } else {
      const glide = authoredGlide(settings.ramps?.[id], parameterValue(id, actual, settings), to, now);
      if (glide) glides[id] = glide;
    }
  }
  return Object.keys(glides).length ? { ...next, glides } : next;
}

// A game parameter moving over time ({ from, to, start, end, curve } or
// { ..., filter: true }; see MusicEngine.gameSync()): along a curve
// (shape(curve, u) of the way there, rising or falling alike), or by
// filtering over time, which closes 99.5% of the gap by `end` and then holds
// the target. Times in any unit, as long as `t` uses the same one.
/** @param {Glide} g @param {number} t */
export function glideValue(g, t) {
  if (t >= g.end) return g.to;
  if (t <= g.start) return g.from;
  const u = (t - g.start) / (g.end - g.start);
  if (g.filter) return g.to + (g.from - g.to) * 200 ** -u;
  return interpolate(g.from, g.to, /** @type {string} */ (g.curve), u);
}
// The game sync in force at `t`: gliding parameters at the value reached.
/** @template {GameSync | null | undefined} S @param {S} sync @param {number} t @returns {S} */
export function syncAt(sync, t) {
  if (!sync?.glides) return sync;
  const parameters = { ...sync.parameters };
  for (const [id, g] of Object.entries(sync.glides)) parameters[id] = glideValue(g, t);
  return /** @type {S} */ ({ groups: sync.groups, parameters });
}
// The switch a group is on: one set by hand, else the one its driving game
// parameter selects, else the caller's default.
/** @param {Id} id @param {GameSync | null | undefined} sync @param {GameSyncSettings | null | undefined} settings @returns {Id} */
export function groupValue(id, sync, settings, fallback = NONE) {
  const chosen = sync?.groups?.[id];
  if (chosen) return chosen;
  const driver = settings?.switchGroups?.[id];
  if (!driver?.points.length) return fallback;
  const x = parameterValue(driver.parameter, sync, settings);
  let value = driver.points[0][1];
  for (const [from, to] of driver.points) if (x >= from) value = to;
  return value;
}
// Volume. An object with any state group (whatever its states set) or a
// volume curve gets a fader of its own in the player.
/** @param {Id} id @param {Nodes} nodes */
export const hasGameSync = (id, nodes) =>
  stateChunks(nodes[id]).length > 0 || propertyCurves(nodes[id], VOLUME).length > 0;

// Gain the game adds to one object right now: the offsets of the states it is
// in plus its game-parameter volume curves. This is what moves during play.
/** @param {Id} id @param {Nodes} nodes @param {GameSync | null | undefined} sync @param {GameSyncSettings | null | undefined} settings */
export function syncDb(id, nodes, sync, settings) {
  return groupDb(id, nodes, sync) + parameterDb(id, nodes, sync, settings);
}

/** @param {Id} id @param {Nodes} nodes @param {GameSync | null | undefined} sync */
export const groupDb = (id, nodes, sync) => propertyValue(id, nodes, VOLUME, { sync, parts: ["states"] });

/** @param {Id} id @param {Nodes} nodes @param {GameSync | null | undefined} sync @param {GameSyncSettings | null | undefined} settings */
export const parameterDb = (id, nodes, sync, settings) =>
  propertyValue(id, nodes, VOLUME, { sync, settings, parts: ["parameters"] });

/** @param {Id} id @param {Nodes} nodes */
export const mixedSync = (id, nodes) =>
  stateChunks(nodes[id]).length > 0 && propertyCurves(nodes[id], VOLUME).length > 0;

/** @param {Id} group @param {Id | undefined} from @param {Id | undefined} to @param {GameSyncSettings | null | undefined} settings */
export function transitionSeconds(group, from, to, settings) {
  const info = settings?.stateGroups?.[group];
  if (!info) return 0;
  const custom = list(info.transitions).find(
    ([a, b]) => a === (from ?? NONE) && b === (to ?? NONE),
  );
  const ms = Number(custom ? custom[2] : info.transitionMs);
  return Number.isFinite(ms) ? Math.max(0, ms) / 1000 : 0;
}

// How one object responds when the game sync values change: the new gain, the
// musical point the change waits for and how long the move takes.
/** @param {Id} id @param {Nodes} nodes @param {GameSync | null | undefined} before @param {GameSync | null | undefined} after @param {GameSyncSettings | null | undefined} settings */
export function syncChange(id, nodes, before, after, settings) {
  const db = syncDb(id, nodes, after, settings);
  if (db === syncDb(id, nodes, before, settings)) return null;
  let wait = "Immediate",
    seconds = 0,
    stateful = false;
  for (const chunk of stateChunks(nodes[id])) {
    const group = chunk.ulStateGroupID,
      from = before?.groups?.[group],
      to = after?.groups?.[group];
    if ((from ?? NONE) === (to ?? NONE)) continue;
    const states = list(chunk.pStates?.AkState);
    /** @param {Id | undefined} value */
    const contribution = value => states.filter(state => state.ulStateID === (value ?? NONE)).reduce((sum, state) => sum + stateValue(state, VOLUME), 0);
    if (contribution(from) === contribution(to)) continue;
    if (!stateful) wait = chunk.eStateSyncType?.label ?? "Immediate";
    stateful = true;
    seconds = Math.max(seconds, transitionSeconds(group, from, to, settings));
  }
  return { db, wait, seconds: stateful ? seconds : 0.05 };
}

// ── Effects ──────────────────────────────────────────────────────────────
// Insert effects on music objects (NodeInitialFxParams), as the extractor
// keeps them. An object that overrides its parent's effects
// (bIsOverrideParentFX) plays through its own list, even an empty one; any
// other takes the list of the nearest object above it that overrides. In
// the music hierarchy a track is the voice, so an effect on a segment or
// container is heard on each track below it that inherits it.
export const PLUGINS = { eq: "6881283", gain: "9109507", flanger: "8192003" }; // 0x00690003, 0x008B0003, 0x007D0003
/** @param {WwiseObject | undefined} node @returns {FxParams | undefined} */
const fxList = (node) => node?.NodeInitialFxParams;
// The object whose effect list `id` plays through; null when none above it
// overrides (the game's data has no list on an object that does not set
// the flag). `chain` is `id` and the objects above it, nearest first.
/** @param {Id} id @param {Nodes} nodes @returns {Id | null} */
export function effectOwner(id, nodes, chain = ancestors(id, nodes)) {
  return chain.find((key) => Number(fxList(nodes[key])?.bIsOverrideParentFX)) ?? null;
}
// The effects `id` plays through, in slot order: [{ owner, slot, id }] for
// each slot of its effective list that is live. A slot with the bypass bit
// is left out (on the Delve container a state seems to switch such slots,
// by state properties (slot << 8) | 0x30, but how Wwise combines that with
// the bit is not known, and their plug-ins are not emulated either); so is
// a rendered one (baked into the recording when the bank was built, with no
// effect object), and every slot when the list bypasses all. A slot whose
// effect object the catalog lacks plays as if absent.
/** @param {Id} id @param {Nodes} nodes @param {Id[]} [chain] @returns {{ owner: Id, slot: string, id: Id }[]} */
export function effectSlots(id, nodes, chain) {
  const owner = effectOwner(id, nodes, chain),
    p = owner === null ? undefined : fxList(nodes[owner]);
  if (!p || Number(p.bBypassAll)) return [];
  return list(p.pFXChunk?.FXChunk)
    .filter((s) => s.bBypass !== "1" && s.bRendered !== "1" && s.fxID !== "0" && nodes[s.fxID])
    .sort((a, b) => Number(a.uFXIndex) - Number(b.uFXIndex))
    .map((s) => ({ owner: /** @type {Id} */ (owner), slot: s.uFXIndex, id: s.fxID }));
}
// An effect's game-parameter curves on plug-in parameter `index` (a curve's
// ParamID on an effect is the plug-in's own parameter, not an AkPropID).
/** @param {WwiseObject | undefined} fx @param {number} index */
export const effectCurves = (fx, index) =>
  list(fx?.pRTPCMgr)
    .flatMap((block) => list(block.RTPC))
    .filter((c) => c.rtpcType?.label === "GameParameter" && Number(c.ParamID?.value) === index);
// Plug-in parameter `index` of effect `fx` as the game has it under `sync`:
// `value`, its setting, with its curves at the parameters' values, each as
// its accumulation says (Exclusive replaces, Multiply scales, the rest add).
/** @param {WwiseObject | undefined} fx @param {number} index @param {number} value @param {GameSync | null | undefined} sync @param {GameSyncSettings | null | undefined} settings */
export function effectValue(fx, index, value, sync, settings) {
  for (const curve of effectCurves(fx, index)) {
    const v = curveValue(curve, parameterValue(curve.RTPCID, sync, settings)),
      accum = curve.rtpcAccum?.label;
    value = accum === "Exclusive" ? v : accum === "Multiply" ? value * v : value + v;
  }
  return value;
}
// The plug-in parameters whose curves the player follows (engine-effects.js
// says what they are, and that their numbering is inferred): the Parametric
// EQ's band gains and frequencies, and the Flanger's wet/dry mix. The Gain
// effect's curves (the game's volume options) are not followed.
/** @type {Record<string, number[]>} */
export const FOLLOWED = {
  [PLUGINS.eq]: [1, 2, 6, 7, 11, 12],
  [PLUGINS.flanger]: [1],
};
/** @param {WwiseObject | undefined} fx */
export const followedCurves = (fx) =>
  (FOLLOWED[/** @type {string} */ (fx?.fxID?.value)] ?? []).flatMap((index) => effectCurves(fx, index));

// A segment only carries its own tempo when it overrides its parent's.
/** @param {Id | undefined} id @param {Nodes} nodes @returns {MeterInfo | undefined} */
export function meterOf(id, nodes) {
  const meter = (/** @type {Id} */ k) => /** @type {MeterInfo} */ (nodes[k].AkMeterInfo);
  const chain = ancestors(id, nodes).filter((k) => nodes[k].AkMeterInfo);
  const own = chain.find((k) => +meter(k).bMeterInfoFlag);
  const flagged = chain.some((k) => "bMeterInfoFlag" in meter(k));
  return nodes[/** @type {Id} */ (own ?? (flagged ? chain.at(-1) : chain[0]))]?.AkMeterInfo;
}

/** @param {Id | undefined} id @param {Nodes | null | undefined} nodes */
export function displayBpm(id, nodes) {
  const tempo = Number(meterOf(id, nodes ?? {})?.fTempo);
  return Number.isFinite(tempo) && tempo > 0 ? Math.round(tempo) : 0;
}

// The length of one beat, bar or grid period of `meter` for a wait
// ("NextBeat", "NextBar", "NextGrid"; 0 for any other, NaN or Infinity
// where the meter has no usable value), in units of `perSecond` a second:
// seconds by default, samples with the engine's rate. The grid's offset is
// left to the caller, who rounds it to its own clock. Shared by syncTime
// below and the engine's Catalog.gridPoint (music-engine-catalog.js).
/** @param {string} wait @param {MeterInfo | null | undefined} meter */
export function meterUnit(wait, meter, perSecond = 1) {
  const beat = (((60 / Number(meter?.fTempo)) * 4) / Number(meter?.uTimeSigBeatValue)) * perSecond;
  if (wait === "NextBeat") return beat;
  if (wait === "NextBar") return beat * Number(meter?.uTimeSigNumBeatsBar);
  if (wait === "NextGrid") return (Number(meter?.fGridPeriod) * perSecond) / 1000;
  return 0;
}
// Next musical boundary at or after `now`, in seconds on the audio clock
// (the player's state-volume changes). `origin` is the audio-clock time of
// the segment's entry cue, where its bars, beats and grid start. Points are
// exact multiples of the unit, rounded up: the engine's own sync points are
// integer samples instead (Catalog.gridPoint and nextGrid, which round each
// point to the nearest sample), so the two can differ by under a sample.
/** @param {string} wait @param {number} origin @param {MeterInfo | null | undefined} meter @param {number} now */
export function syncTime(wait, origin, meter, now) {
  const unit = meterUnit(wait, meter);
  let first = origin;
  if (wait === "NextGrid") first += Number(meter?.fGridOffset) / 1000 || 0;
  if (!(unit > 0) || !Number.isFinite(unit) || !Number.isFinite(first))
    return now;
  return Math.max(now, first + Math.ceil((now - first) / unit) * unit);
}

// Schedules gain moves on an AudioParam while remembering them, so a new move
// can start from wherever an earlier one has reached. Wwise moves volume
// transitions through linear gain, hence the linear ramps.
export class Fader {
  /** @param {AudioParam} param @param {number} gain */
  constructor(param, gain) {
    this.param = param;
    /** [time, gain] points. @type {[number, number][]} */
    this.path = [[0, gain]];
    param.value = gain;
  }
  /** @param {number} t */
  at(t) {
    const path = this.path;
    let i = path.length - 1;
    while (i > 0 && path[i][0] > t) i--;
    const [t0, v0] = path[i],
      next = path[i + 1];
    if (t <= t0 || !next) return v0;
    return v0 + ((next[1] - v0) * (t - t0)) / (next[0] - t0);
  }
  /** @param {number} gain @param {number} now */
  set(gain, now, start = now, seconds = 0) {
    start = Math.max(start, now);
    /** @type {[number, number][]} */
    const path = [
      [now, this.at(now)],
      ...this.path.filter(([t]) => t > now && t < start),
      [start, this.at(start)],
      [start + seconds, gain],
    ];
    this.path = path;
    this.schedule(path, now);
  }
  // Moves along [time, gain] points from the first, linearly between them
  // (a game parameter gliding through a volume curve).
  /** @param {[number, number][]} points @param {number} now */
  follow(points, now) {
    this.path = points;
    this.schedule(points, now);
  }
  // A path jumps to its first point, and to any point no later than the one
  // before it; it ramps to the rest.
  /** @param {[number, number][]} path @param {number} now */
  schedule(path, now) {
    writePoints(
      this.param,
      path.map(([t, gain], i) => [t, gain, !(i > 0 && t > path[i - 1][0])]),
      now,
    );
  }
}

// Values over time on an AudioParam, the one form all of the player's
// automation takes: points [time, value, jump] in seconds, where a jump sets
// the value at its time and any other point ramps linearly to it from the
// point before. With `cancel`, what the param had scheduled from that time
// on is dropped first.
/** @param {AudioParam} param @param {Iterable<ParamPoint>} points @param {number | null} [cancel] */
export function writePoints(param, points, cancel) {
  if (cancel != null) param.cancelScheduledValues(cancel);
  for (const [t, value, jump] of points)
    if (jump) param.setValueAtTime(value, t);
    else param.linearRampToValueAtTime(value, t);
}

// Which sub-track a switch track plays for the current game sync values.
// "-1" matches no clip: the track stays silent on a switch it has no part for.
/** @param {WwiseObject | undefined} track @param {GameSync | null | undefined} sync @param {GameSyncSettings | null | undefined} settings */
export function switchTake(track, sync, settings) {
  const params = track?.SwitchParams;
  if (!params) return undefined;
  const current = groupValue(
    params.uGroupID,
    sync,
    settings,
    params.uDefaultSwitch,
  );
  return String(list(params.arSwitchAssoc).indexOf(current));
}
// Default takes with every switch track moved to the take the game would play.
/**
 * @param {Record<Id, string>} takes @param {Segment | null | undefined} segment @param {Nodes} nodes
 * @param {GameSync | null | undefined} sync @param {GameSyncSettings | null | undefined} settings
 * @param {Record<Id, unknown> | null} [pinned]
 */
export function followSwitches(takes, segment, nodes, sync, settings, pinned) {
  for (const track of segment?.tracks ?? []) {
    const take = switchTake(nodes[track.id], sync, settings);
    if (take !== undefined && !pinned?.[track.id]) takes[track.id] = take;
  }
  return takes;
}

// The state groups and game parameters that can change how this segment sounds.
/**
 * @typedef {{ id: Id, name: string, min: number, max: number, initial: number }} ParameterControl
 * @typedef {{ id: Id, name: string, fallback: Id, states: [Id, string][] }} GroupControl
 */
/**
 * @param {Segment | null | undefined} segment @param {Nodes} nodes @param {GameSyncSettings | null | undefined} settings
 * @returns {{ groups: GroupControl[], parameters: ParameterControl[] }}
 */
export function syncControls(segment, nodes, settings) {
  /** @type {Map<Id, Omit<GroupControl, "states"> & { states: Map<Id, string> }>} */
  const groups = new Map(),
    /** @type {Map<Id, ParameterControl>} */
    parameters = new Map();
  /** @param {Id} id @param {string} fallback */
  const name = (id, fallback) => settings?.names?.[id] ?? fallback + " " + id;
  /** @param {Id} id @param {number[]} xs */
  function parameter(id, xs) {
    const entry = parameters.get(id) ?? {
      id,
      name: name(id, "Game parameter"),
      min: Infinity,
      max: -Infinity,
      initial: parameterValue(id, null, settings),
    };
    entry.min = Math.min(entry.min, entry.initial, ...xs);
    entry.max = Math.max(entry.max, entry.initial, ...xs);
    parameters.set(id, entry);
  }
  /** @param {Id} id @param {Id[]} states @param {Id} fallback */
  function group(id, states, fallback) {
    if (!groups.has(id))
      groups.set(id, {
        id,
        name: name(id, "State group"),
        fallback,
        states: new Map(),
      });
    const entry = /** @type {Omit<GroupControl, "states"> & { states: Map<Id, string> }} */ (groups.get(id));
    for (const s of states)
      if (s !== NONE) entry.states.set(s, name(s, "State"));
  }
  const ids = [
    ...(segment?.tracks ?? []).map((t) => t.id),
    ...ancestors(segment?.id, nodes),
  ];
  for (const id of ids) {
    const node = nodes[id];
    for (const chunk of stateChunks(node))
      group(
        chunk.ulStateGroupID,
        list(chunk.pStates?.AkState).map((s) => s.ulStateID),
        NONE,
      );
    if (node?.SwitchParams) {
      const id = node.SwitchParams.uGroupID,
        driver = settings?.switchGroups?.[id];
      if (driver?.points.length)
        parameter(
          driver.parameter,
          driver.points.map(([from]) => from),
        );
      else
        group(
          id,
          list(node.SwitchParams.arSwitchAssoc),
          node.SwitchParams.uDefaultSwitch,
        );
    }
    // The curves of every property the player follows: a parameter that
    // only opens or closes a filter is a control too.
    for (const curve of Object.values(PROPERTIES).flatMap((names) => propertyCurves(node, names)))
      parameter(
        curve.RTPCID,
        list(curve.pRTPCMgr?.AkRTPCGraphPoint).map((p) => Number(p.From)),
      );
  }
  // And those of the effects the tracks play through that the player follows.
  for (const track of segment?.tracks ?? [])
    for (const slot of effectSlots(track.id, nodes, [track.id, ...ancestors(segment?.id, nodes)]))
      for (const curve of followedCurves(nodes[slot.id]))
        parameter(curve.RTPCID, list(curve.pRTPCMgr?.AkRTPCGraphPoint).map((p) => Number(p.From)));
  return {
    groups: [...groups.values()].map((g) => ({
      ...g,
      states: [...g.states].sort((a, b) => a[1].localeCompare(b[1])),
    })),
    parameters: [...parameters.values()],
  };
}
