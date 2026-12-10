// Wwise runtime maths shared by the player, the exporter and the tests.
// Curve shapes and RTPC scaling follow bnnm's wwiser research; the value
// ranges were checked against a v154 Star Citizen catalog.
import type { PlayableSegment } from "../../types/player.d.ts";
import type {
  ClipAutomation,
  Enum,
  FxParams,
  GameSyncSettings,
  GraphPoint,
  Id,
  MeterInfo,
  OneOrMany,
  ParameterRamp,
  PropBundles,
  RtpcCurve,
  StateEntry,
  WwiseObject,
} from "../../types/catalog.d.ts";
import defaults from "../music-logic/engine/defaults.json" with { type: "json" };

/** The catalog's objects by id. */
export type Nodes = Record<Id, WwiseObject>;
/** A property's names in Wwise, whose values add up (PROPERTIES). */
export type Names = string | string[];
/** A game parameter moving over time (see glideValue): along `curve`, or by
 * filtering over time when `filter` is set. */
export type Glide = { from: number, to: number, start: number, end: number, curve?: string, filter?: true };
/** The game sync the player has set: the state or switch of each group, each
 * game parameter's value, and the parameters still gliding to theirs. */
export type GameSync = { groups?: Record<string, Id>, parameters?: Record<string, number>, glides?: Record<string, Glide> };
/** A graph point as the player uses it. */
export type Point = { x: number, y: number, shape: string };
/** [seconds, value, jump]: see writePoints. */
export type ParamPoint = [number, number, boolean];

export const list = <T>(x: OneOrMany<T> | null | undefined): T[] => (x == null ? [] : Array.isArray(x) ? x : [x]);

export const amplitude = (db: number) => 10 ** (db / 20);
export const NONE = 748895195; // FNV-1 of "none": a state group with no state set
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

const shapes: Record<string, (t: number) => number> = {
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
export function shape(name: string, t: number) {
  return (shapes[name] ?? ((x) => x))(Math.min(1, Math.max(0, t)));
}
// The value `u` (0..1) of the way from `from` to `to` along `curve`:
// shape(curve, u) of the difference, rising or falling alike (Wwise does not
// mirror a curve that falls). Every curve the player applies goes through
// here; `by` stands in for shape() where a caller passes its own.
export function interpolate(from: number, to: number, curve: string, u: number, by = shape) {
  return from + (to - from) * by(curve, u);
}

function graph(points: OneOrMany<GraphPoint> | undefined): Point[] {
  return list(points).map((p) => ({
    x: Number(p.From),
    y: Number(p.To),
    shape: p.Interp?.label ?? "Linear",
  }));
}
// A graph's value at parameter value `x` (not engine gain breakpoints:
// those are music-engine-envelope.ts's valueAt).
function graphValue(points: Point[], x: number) {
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

export const evaluate = (points: OneOrMany<GraphPoint> | undefined, x: number) => graphValue(graph(points), x);

// What a game-parameter curve gives its property at parameter value `x`, in
// the property's own unit. A "dB" scaled curve stores gain - 1, so -1 is
// silence and 0 leaves the level alone; other curves store the value itself.
export function curveValue(curve: RtpcCurve, x: number) {
  const v = evaluate(curve.pRTPCMgr?.AkRTPCGraphPoint, x);
  if (curve.eScaling?.label !== "dB") return v;
  return v <= -1 ? -96.3 : 20 * Math.log10(1 + Math.min(1, v));
}
export const curveDb = curveValue;

// Clip automation as gain points [seconds, gain, jump] (see writePoints),
// from where playback enters the clip. Volume points use the same gain - 1
// storage as dB curves; fades store gain directly. Curved spans become short
// linear pieces.
export function envelope(automation: ClipAutomation, skip = 0, pieces = 16): ParamPoint[] {
  const offset = automation.eAutoType?.label === "Volume" ? 1 : 0;
  const points = graph(automation.pArrayGraphPoints?.AkRTPCGraphPoint).map(
    (p) => ({ ...p, y: Math.max(0, p.y + offset) }),
  );
  if (!points.length) return [];

  const steps: ParamPoint[] = [[0, graphValue(points, skip), true]];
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

/** `id` and the objects above it, nearest first. */
export function ancestors(key: Id | string | undefined, nodes: Nodes): Id[] {

  const result: Id[] = [];
  if (key == null || !Object.hasOwn(nodes, key)) return result;
  let id: Id | undefined = typeof key === "string" && Number.isSafeInteger(Number(key)) ? Number(key) : key as Id;
  while (id != null && Object.hasOwn(nodes, id) && nodes[id] && !result.includes(id)) {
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
const stateChunks = (node: WwiseObject | undefined) => list(node?.pStateChunks?.AkStateGroupChunk);
// The ids of the properties followed, as bank version 154 numbers them
// (AkPropID). All three places number a property the same way: the game's
// own data shows it (a curve on id 1 runs over ±4800 cents and is driven by a
// parameter named Pitch; curves on 2 and 3 accumulate as filters, 0 to 100).
// An index made before the extractor knew that labels a curve's or a
// state's 2 "Pitch" and 3 "LPF", by the numbering of older banks, so a
// property is known by its id wherever one was stored, and by its label only
// where there is none.
const PROPERTY_IDS: Record<string, string> = { 0: "Volume", 1: "Pitch", 2: "LPF", 3: "HPF", 5: "MakeUpGain" };

export const propertyName = (e: Enum | undefined) => (e?.value == null ? e?.label : (PROPERTY_IDS[e.value] ?? ""));

const isNamed = (names: Names, e: Enum | undefined) => {
  const property = propertyName(e);
  return property !== undefined && list(names).includes(property);
};

const named = (bundles: PropBundles | undefined, names: Names) =>
  list(bundles)
    .flatMap((b) => list(b.AkPropBundle))
    .filter((p) => isNamed(names, p.pID));
// A bundle's values of the property, added up; what is not a number counts 0.
function bundleValue(bundles: PropBundles | undefined, names: Names) {
  let value = 0;
  for (const p of named(bundles, names)) {
    const v = Number(p.pValue);
    if (Number.isFinite(v)) value += v;
  }
  return value;
}

const stateValue = (state: StateEntry, names: Names) => bundleValue(state[BUNDLE]?.pProps, names);
const stateAccum = (node: WwiseObject | undefined, names: Names) =>
  list(node?.stateProps?.AkStatePropertyInfo).find((info) => isNamed(names, info.PropertyId))?.accumType?.label;
// An object's game-parameter curves for the property.
export const propertyCurves = (node: WwiseObject | undefined, names: Names) =>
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
// game-parameter curves at the parameters' values ("parameters"), combined in
// that order; `parts` picks which of them count. A Randomizer's range is not
// among them: it is drawn per play (randomOffsets).
export function propertyValue(id: Id, nodes: Nodes, names: Names, { sync, settings, parts = PARTS }: { sync?: GameSync | null, settings?: Partial<GameSyncSettings> | null, parts?: string[] } = {}) {
  const node = nodes[id];
  let value = parts.includes("own") ? bundleValue(node?.pProps, names) : 0;
  if (parts.includes("states")) {
    const accum = stateAccum(node, names);
    const values: number[] = [];
    for (const chunk of stateChunks(node)) {
      const current = sync?.groups?.[chunk.ulStateGroupID] ?? NONE;
      for (const state of list(chunk.pStates?.AkState))
        if (state.ulStateID === current && named(state[BUNDLE]?.pProps, names).length)
          values.push(stateValue(state, names));
    }
    if (values.length) {
      if (accum === "Exclusive") value = values.at(-1)!;
      else if (accum === "Maximum") value = Math.max(parts.includes("own") ? value : -Infinity, ...values);
      else if (accum === "Multiply") {
        if (!parts.includes("own")) value = 1;
        for (const v of values) value *= v;
      } else {
        for (const v of values) value += v;
      }
    }
  }
  if (parts.includes("parameters"))
    for (const curve of propertyCurves(node, names))
      value += curveValue(curve, parameterValue(curve.RTPCID, sync, settings));
  return value;
}
// What of a property an object has at all: { set, moves, random? }: a value
// of its own other than 0, states or curves that move it with the game sync,
// and (only when it has one) a Randomizer (propertyRanges).
export function propertyUse(id: Id, nodes: Nodes, names: Names) {
  const node = nodes[id],
    has = (bundles: PropBundles | undefined) => named(bundles, names).some((p) => Number(p.pValue));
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
export const propertyRanges = (id: Id, nodes: Nodes, names: Names) =>
  named(nodes[id]?.pProps, names)
    .filter((p) => p.min != null || p.max != null)
    .map((p) => ({ min: Number(p.min) || 0, max: Number(p.max) || 0 }));
// One play's draws for objects `ids` (a track and the objects above it):
// { id: { volume, LPF, HPF } } for each property of PROPERTIES an object has
// a range of. `random(key)` gives a number in [0, 1) for each range, keyed by
// object, property and range ("id|LPF|0"), so a caller can make the same
// draws again. The documentation does not say how an offset is spread
// between min and max: a uniform draw is assumed.
export function randomOffsets(ids: Iterable<Id>, nodes: Nodes, random: (key: string) => number = Math.random): Record<Id, Record<string, number>> {

  const offsets: Record<Id, Record<string, number>> = {};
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
export const offsetSum = (offsets: Record<Id, Record<string, number>> | null | undefined, ids: Id[], property: string) =>
  ids.reduce((sum, id) => sum + (offsets?.[id]?.[property] ?? 0), 0);

// A filter property of one object, "LPF" or "HPF" (0 to 100, and offsets to
// it), as the game has it now, and whether the object has one at all (a
// Randomizer's draw is the player's to add: randomOffsets).
export const filterValue = (id: Id, nodes: Nodes, sync: GameSync | null | undefined, settings: Partial<GameSyncSettings> | null | undefined, name: Names) => propertyValue(id, nodes, name, { sync, settings });

export const filterUse = (id: Id, nodes: Nodes, name: Names) => propertyUse(id, nodes, name);
// The cutoff frequency (Hz) of a Wwise low-pass or high-pass filter value,
// 0 to 100, by the curve of Audiokinetic's table of them ("Associating
// low-pass and high-pass filter values with their corresponding cutoff
// frequencies"): a low-pass falls in a line from 20 kHz to 7 kHz at 30, then
// by 9 % a step (1249 Hz at 50, 17 Hz at 100); a high-pass value v cuts
// where the low-pass value 100 - v does (94 Hz at 20, 7 kHz at 70).
export function cutoffHz(name: string, value: number | string) {
  const x = Math.min(100, Math.max(0, Number(value) || 0)),
    v = name === "HPF" ? 100 - x : x;
  return v <= 30 ? 20000 - (13000 / 30) * v : 7000 / 1.09 ** (v - 30);
}

export function parameterValue(id: Id | `${number}`, sync: GameSync | null | undefined, settings: Partial<GameSyncSettings> | null | undefined): number {
  const value = sync?.parameters?.[id];
  if (typeof value === "number") return value;
  const name = settings?.names?.[id];
  const overrides: Record<string, number> = defaults.parameters;
  if (typeof name === "string" && Object.hasOwn(overrides, name)) return overrides[name];
  const initial = settings?.parameters?.[id];
  return typeof initial === "number" ? initial : 0;
}
// Engine time is measured in samples and Library audio time in seconds.
export function authoredGlide(ramp: ParameterRamp | undefined, from: number, to: number, start: number, samplesPerSecond?: number): Glide | null {
  if (!ramp) return null;
  const rate = to > from ? ramp.up : ramp.down;
  if (!(rate > 0) || from === to) return null;
  const filter = ramp.type === "FilteringOverTime";
  if (!filter && ramp.type !== "SlewRate") return null;
  const seconds = filter ? rate : Math.abs(to - from) / rate;
  const duration = samplesPerSecond
    ? Math.max(1, (filter ? Math.round : Math.ceil)(seconds * samplesPerSecond))
    : seconds;
  return { from, to, start, end: start + duration, ...(filter ? { filter: true as const } : { curve: "Linear" }) };
}

// A Library edit can reverse a moving parameter while other glides carry on.
export function withParameterGlides(before: GameSync & { parameters: Record<string, number> }, next: GameSync & { parameters: Record<string, number> }, settings: Partial<GameSyncSettings>, now: number) {
  const actual = syncAt(before, now);

  const glides: Record<string, Glide> = {};
  const ids = new Set([...Object.keys(before.parameters), ...Object.keys(next.parameters), ...Object.keys(before.glides ?? {})]);
  for (const id of ids as Set<`${number}`>) {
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
export function glideValue(g: Glide, t: number) {
  if (t >= g.end) return g.to;
  if (t <= g.start) return g.from;
  const u = (t - g.start) / (g.end - g.start);
  if (g.filter) return g.to + (g.from - g.to) * 200 ** -u;
  return interpolate(g.from, g.to, g.curve ?? "Linear", u);
}
// The game sync in force at `t`: gliding parameters at the value reached.
export function syncAt<S extends GameSync | null | undefined>(sync: S, t: number): S {
  if (!sync?.glides) return sync;
  const parameters = { ...sync.parameters };
  for (const [id, g] of Object.entries(sync.glides)) parameters[id] = glideValue(g, t);
  return ({ groups: sync.groups, parameters } as S);
}
// The switch a group is on: one set by hand, else the one its driving game
// parameter selects, else the caller's default.
export function groupValue(id: Id | `${number}`, sync: GameSync | null | undefined, settings: Partial<GameSyncSettings> | null | undefined, fallback = NONE): Id {
  const chosen = sync?.groups?.[id];
  if (chosen != null) return chosen;
  const driver = settings?.switchGroups?.[id];
  if (!driver?.points.length) return fallback;
  const x = parameterValue(driver.parameter, sync, settings);
  let value = driver.points[0][1];
  for (const [from, to] of driver.points) if (x >= from) value = to;
  return value;
}
// Volume. An object with any state group (whatever its states set) or a
// volume curve gets a fader of its own in the player.
export const hasGameSync = (id: Id, nodes: Nodes) =>
  stateChunks(nodes[id]).length > 0 || propertyCurves(nodes[id], VOLUME).length > 0;

// Gain the game adds to one object right now: the offsets of the states it is
// in plus its game-parameter volume curves. This is what moves during play.
export function syncDb(id: Id, nodes: Nodes, sync: GameSync | null | undefined, settings: Partial<GameSyncSettings> | null | undefined) {
  return groupDb(id, nodes, sync) + parameterDb(id, nodes, sync, settings);
}

export const groupDb = (id: Id, nodes: Nodes, sync: GameSync | null | undefined) => propertyValue(id, nodes, VOLUME, { sync, parts: ["states"] });

export const parameterDb = (id: Id, nodes: Nodes, sync: GameSync | null | undefined, settings: Partial<GameSyncSettings> | null | undefined) =>
  propertyValue(id, nodes, VOLUME, { sync, settings, parts: ["parameters"] });

export const mixedSync = (id: Id, nodes: Nodes) =>
  stateChunks(nodes[id]).length > 0 && propertyCurves(nodes[id], VOLUME).length > 0;

export function transitionSeconds(group: Id, from: Id | undefined, to: Id | undefined, settings: Partial<GameSyncSettings> | null | undefined) {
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
export function syncChange(id: Id, nodes: Nodes, before: GameSync | null | undefined, after: GameSync | null | undefined, settings: Partial<GameSyncSettings> | null | undefined) {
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
    const contribution = (sync: GameSync | null | undefined, value: Id | undefined) =>
      groupDb(id, nodes, { ...sync, groups: { ...sync?.groups, [group]: value ?? NONE } });
    if (contribution(before, from) === contribution(before, to) && contribution(after, from) === contribution(after, to)) continue;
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
export const PLUGINS = { eq: 6881283, gain: 9109507, flanger: 8192003 }; // 0x00690003, 0x008B0003, 0x007D0003

const fxList = (node: WwiseObject | undefined): FxParams | undefined => node?.NodeInitialFxParams;
// The object whose effect list `id` plays through; null when none above it
// overrides (the game's data has no list on an object that does not set
// the flag). `chain` is `id` and the objects above it, nearest first.
export function effectOwner(id: Id, nodes: Nodes, chain = ancestors(id, nodes)): Id | null {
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
export function effectSlots(id: Id, nodes: Nodes, chain?: Id[]): { owner: Id, slot: number, id: Id }[] {
  const owner = effectOwner(id, nodes, chain),
    p = owner === null ? undefined : fxList(nodes[owner]);
  if (owner === null || !p || Number(p.bBypassAll)) return [];
  return list(p.pFXChunk?.FXChunk)
    .filter((s) => s.bBypass !== 1 && s.bRendered !== 1 && s.fxID !== 0 && nodes[s.fxID])
    .sort((a, b) => Number(a.uFXIndex) - Number(b.uFXIndex))
    .map((s) => ({ owner, slot: s.uFXIndex, id: s.fxID }));
}
// An effect's game-parameter curves on plug-in parameter `index` (a curve's
// ParamID on an effect is the plug-in's own parameter, not an AkPropID).
export const effectCurves = (fx: WwiseObject | undefined, index: number) =>
  list(fx?.pRTPCMgr)
    .flatMap((block) => list(block.RTPC))
    .filter((c) => c.rtpcType?.label === "GameParameter" && Number(c.ParamID?.value) === index);
// Plug-in parameter `index` of effect `fx` as the game has it under `sync`:
// `value`, its setting, with its curves at the parameters' values, each as
// its accumulation says (Exclusive replaces, Multiply scales, the rest add).
export function effectValue(fx: WwiseObject | undefined, index: number, value: number, sync: GameSync | null | undefined, settings: Partial<GameSyncSettings> | null | undefined) {
  for (const curve of effectCurves(fx, index)) {
    const v = curveValue(curve, parameterValue(curve.RTPCID, sync, settings)),
      accum = curve.rtpcAccum?.label;
    value = accum === "Exclusive" ? v : accum === "Multiply" ? value * v : value + v;
  }
  return value;
}
// The plug-in parameters whose curves the player follows (engine-effects.ts
// says what they are, and that their numbering is inferred): the Parametric
// EQ's band gains and frequencies, and the Flanger's wet/dry mix. The Gain
// effect's curves (the game's volume options) are not followed.
export const FOLLOWED: Record<string, number[]> = {
  [PLUGINS.eq]: [1, 2, 6, 7, 11, 12],
  [PLUGINS.flanger]: [1],
};

export const followedCurves = (fx: WwiseObject | undefined) =>
  (FOLLOWED[fx?.fxID?.value ?? -1] ?? []).flatMap((index) => effectCurves(fx, index));

// A segment only carries its own tempo when it overrides its parent's.
export function meterOf(id: Id | string | undefined, nodes: Nodes): MeterInfo | undefined {
  const meter = (k: Id) =>  (nodes[k].AkMeterInfo as MeterInfo);
  const chain = ancestors(id, nodes).filter((k) => nodes[k].AkMeterInfo);
  const own = chain.find((k) => +meter(k).bMeterInfoFlag);
  const flagged = chain.some((k) => "bMeterInfoFlag" in meter(k));
  return nodes[(own ?? (flagged ? chain.at(-1) : chain[0]) as Id)]?.AkMeterInfo;
}

export function displayBpm(id: Id | string | undefined, nodes: Nodes | null | undefined) {
  const tempo = Number(meterOf(id, nodes ?? {})?.fTempo);
  return Number.isFinite(tempo) && tempo > 0 ? Math.round(tempo) : 0;
}

// The length of one beat, bar or grid period of `meter` for a wait
// ("NextBeat", "NextBar", "NextGrid"; 0 for any other, NaN or Infinity
// where the meter has no usable value), in units of `perSecond` a second:
// seconds by default, samples with the engine's rate. The grid's offset is
// left to the caller, who rounds it to its own clock. Shared by syncTime
// below and the engine's Catalog.gridPoint (music-engine-catalog.ts).
export function meterUnit(wait: string, meter: MeterInfo | null | undefined, perSecond = 1) {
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
export function syncTime(wait: string, origin: number, meter: MeterInfo | null | undefined, now: number) {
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
  param: AudioParam;
  path: [number, number][];

  constructor(param: AudioParam, gain: number) {
    this.param = param;
    /** [time, gain] points. */
    this.path = [[0, gain]];
    param.value = gain;
  }

  at(t: number) {
    const path = this.path;
    let i = path.length - 1;
    while (i > 0 && path[i][0] > t) i--;
    const [t0, v0] = path[i],
      next = path[i + 1];
    if (t <= t0 || !next) return v0;
    return v0 + ((next[1] - v0) * (t - t0)) / (next[0] - t0);
  }

  set(gain: number, now: number, start = now, seconds = 0) {
    start = Math.max(start, now);

    const path: [number, number][] = [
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
  follow(points: [number, number][], now: number) {
    this.path = points;
    this.schedule(points, now);
  }
  // A path jumps to its first point, and to any point no later than the one
  // before it; it ramps to the rest.
  schedule(path: [number, number][], now: number) {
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
const scheduled = new WeakMap<AudioParam, ParamPoint[]>();

export function scheduledValue(param: AudioParam, time: number) {
  const path = scheduled.get(param);
  if (!path?.length) return param.value;
  let value = param.value;
  for (let i = 0; i < path.length; i++) {
    const [at, next, jump] = path[i];
    if (at > time) {
      if (jump || !i) return value;
      const start = path[i - 1][0];
      return value + (next - value) * (time - start) / (at - start);
    }
    value = next;
  }
  return value;
}

export function writePoints(param: AudioParam, points: Iterable<ParamPoint>, cancel?: number | null) {
  const next = Array.from(points);
  if (cancel != null) {
    if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(cancel);
    else {
      param.cancelScheduledValues(cancel);
      const previous = scheduled.get(param) ?? [];
      const end = previous.findIndex(([time]) => time >= cancel);
      if (end > 0 && !previous[end][2]) {
        const [start, from] = previous[end - 1], [stop, to] = previous[end];
        if (stop > start) param.linearRampToValueAtTime(from + (to - from) * (cancel - start) / (stop - start), cancel);
      }
    }
  }
  scheduled.set(param, next);
  for (const [t, value, jump] of next)
    if (jump) param.setValueAtTime(value, t);
    else param.linearRampToValueAtTime(value, t);
}

// Which sub-track a switch track plays for the current game sync values.
// "-1" matches no clip: the track stays silent on a switch it has no part for.
export function switchTake(track: WwiseObject | undefined, sync: GameSync | null | undefined, settings: Partial<GameSyncSettings> | null | undefined) {
  const params = track?.SwitchParams;
  if (!params) return undefined;
  const current = groupValue(
    params.uGroupID,
    sync,
    settings,
    params.uDefaultSwitch,
  );
  return list(params.arSwitchAssoc).indexOf(current);
}
// Default takes with every switch track moved to the take the game would play.
export function followSwitches(takes: Record<Id, number>, segment: PlayableSegment | null | undefined, nodes: Nodes, sync: GameSync | null | undefined, settings: Partial<GameSyncSettings> | null | undefined, pinned?: Record<Id, unknown> | null) {
  for (const track of segment?.tracks ?? []) {
    const take = switchTake(nodes[track.id], sync, settings);
    if (take !== undefined && pinned?.[track.id] == null) takes[track.id] = take;
  }
  return takes;
}

// The state groups and game parameters that can change how this segment sounds.
export type ParameterControl = { id: Id, name: string, min: number, max: number, initial: number };
export type GroupControl = { id: Id, name: string, fallback: Id, states: [Id, string][] };

export function syncControls(segment: PlayableSegment | null | undefined, nodes: Nodes, settings: Partial<GameSyncSettings> | null | undefined): { groups: GroupControl[], parameters: ParameterControl[] } {

  const groups = new Map<Id, Omit<GroupControl, "states"> & { states: Map<Id, string> }>();
  const parameters = new Map<Id, ParameterControl>();

  const name = (id: Id, fallback: string) => settings?.names?.[id] ?? fallback + " " + id;

  function parameter(id: Id, xs: number[]) {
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

  function group(id: Id, states: Id[], fallback: Id) {
    if (!groups.has(id))
      groups.set(id, {
        id,
        name: name(id, "State group"),
        fallback,
        states: new Map(),
      });
    const entry = groups.get(id)!;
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
