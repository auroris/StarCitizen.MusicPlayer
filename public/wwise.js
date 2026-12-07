// Wwise runtime maths shared by the player, the exporter and the tests.
// Curve shapes and RTPC scaling follow bnnm's wwiser research; the value
// ranges were checked against a v154 Star Citizen catalog.
import defaults from "./music-engine-defaults.json" with { type: "json" };

export const list = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
export const amplitude = (db) => 10 ** (db / 20);
export const NONE = "748895195"; // FNV-1 of "none": a state group with no state set
const GAIN = ["Volume", "MakeUpGain"];
const BUNDLE = "AkPropBundle<float,unsigned short>";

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
export function shape(name, t) {
  return (shapes[name] ?? ((x) => x))(Math.min(1, Math.max(0, t)));
}
function graph(points) {
  return list(points).map((p) => ({
    x: Number(p.From),
    y: Number(p.To),
    shape: p.Interp?.label ?? "Linear",
  }));
}
function valueAt(points, x) {
  if (!points.length) return 0;
  if (x <= points[0].x) return points[0].y;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    if (x > b.x) continue;
    if (a.shape === "Constant" || b.x === a.x) return x < b.x ? a.y : b.y;
    return a.y + (b.y - a.y) * shape(a.shape, (x - a.x) / (b.x - a.x));
  }
  return points.at(-1).y;
}
export const evaluate = (points, x) => valueAt(graph(points), x);

// A "dB" scaled curve stores gain - 1, so -1 is silence and 0 leaves the level alone.
export function curveDb(curve, x) {
  const v = evaluate(curve.pRTPCMgr?.AkRTPCGraphPoint, x);
  if (curve.eScaling?.label !== "dB") return v;
  return v <= -1 ? -96.3 : 20 * Math.log10(1 + Math.min(1, v));
}

// Clip automation as gain breakpoints, in seconds from where playback enters
// the clip. Volume points use the same gain - 1 storage as dB curves; fades
// store gain directly. Curved spans become short linear pieces.
export function envelope(automation, skip = 0, pieces = 16) {
  const offset = automation.eAutoType?.label === "Volume" ? 1 : 0;
  const points = graph(automation.pArrayGraphPoints?.AkRTPCGraphPoint).map(
    (p) => ({ ...p, y: Math.max(0, p.y + offset) }),
  );
  if (!points.length) return [];
  const steps = [{ at: 0, gain: valueAt(points, skip), jump: true }];
  if (points[0].x > skip)
    steps.push({ at: points[0].x - skip, gain: points[0].y, jump: true });
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    if (b.x <= skip) continue;
    if (a.shape === "Constant" || b.x === a.x) {
      steps.push({ at: b.x - skip, gain: b.y, jump: true });
      continue;
    }
    const from = Math.max(a.x, skip),
      count = a.shape === "Linear" ? 1 : pieces;
    for (let k = 1; k <= count; k++) {
      const x = k === count ? b.x : from + ((b.x - from) * k) / count;
      steps.push({ at: x - skip, gain: valueAt(points, x), jump: false });
    }
  }
  return steps;
}

export function ancestors(id, nodes) {
  const result = [];
  while (id && Object.hasOwn(nodes, id) && nodes[id] && !result.includes(id)) {
    result.push(id);
    id = nodes[id].parent?.[0];
  }
  return result;
}
const stateChunks = (node) => list(node?.pStateChunks?.AkStateGroupChunk);
const curves = (node) =>
  list(node?.pRTPCMgr)
    .flatMap((block) => list(block.RTPC))
    .filter(
      (c) =>
        c.rtpcType?.label === "GameParameter" &&
        GAIN.includes(c.ParamID?.label),
    );
function stateDb(state) {
  let db = 0;
  for (const prop of list(state[BUNDLE]?.pProps).flatMap((b) =>
    list(b.AkPropBundle),
  ))
    if (GAIN.includes(prop.pID?.label)) db += Number(prop.pValue) || 0;
  return db;
}
// A filter property of one object, "LPF" or "HPF" (0 to 100, and offsets to
// it), as the game has it now: what it is set to, the offsets of the states
// it is in and its game-parameter curves.
export function filterValue(id, nodes, sync, settings, name) {
  const node = nodes[id],
    named = (bundles) => list(bundles).flatMap((b) => list(b.AkPropBundle)).filter((p) => p.pID?.label === name);
  let value = 0;
  for (const p of named(node?.pProps)) value += Number(p.pValue) || 0;
  for (const chunk of stateChunks(node)) {
    const current = sync?.groups?.[chunk.ulStateGroupID] ?? NONE;
    for (const state of list(chunk.pStates?.AkState))
      if (state.ulStateID === current) for (const p of named(state[BUNDLE]?.pProps)) value += Number(p.pValue) || 0;
  }
  for (const c of filterCurves(node, name)) value += evaluate(c.pRTPCMgr?.AkRTPCGraphPoint, parameterValue(c.RTPCID, sync, settings));
  return value;
}
const filterCurves = (node, name) =>
  list(node?.pRTPCMgr)
    .flatMap((block) => list(block.RTPC))
    .filter((c) => c.rtpcType?.label === "GameParameter" && c.ParamID?.label === name);
// What of that an object has at all: { set, moves } (moves: with the game sync).
export function filterUse(id, nodes, name) {
  const node = nodes[id],
    has = (bundles) => list(bundles).flatMap((b) => list(b.AkPropBundle)).some((p) => p.pID?.label === name && Number(p.pValue));
  const moves =
    filterCurves(node, name).length > 0 ||
    stateChunks(node).some((chunk) => list(chunk.pStates?.AkState).some((state) => has(state[BUNDLE]?.pProps)));
  return { set: has(node?.pProps), moves };
}
// The cutoff frequency (Hz) of a Wwise low-pass or high-pass filter value.
// Wwise maps its 0 to 100 scale onto frequency by a curve of its own; these
// points approximate it (they are not from Audiokinetic's table, which could
// not be consulted) and are joined geometrically. 0 or less filters nothing.
const CUTOFF = {
  LPF: [20000, 12000, 8000, 5600, 3600, 2300, 1500, 1000, 640, 400, 100],
  HPF: [10, 40, 80, 150, 250, 450, 900, 1800, 3550, 7100, 14000],
};
export function cutoffHz(name, value) {
  const table = CUTOFF[name],
    x = Math.min(100, Math.max(0, Number(value) || 0)) / 10,
    i = Math.min(9, Math.floor(x));
  return table[i] * (table[i + 1] / table[i]) ** (x - i);
}
export function parameterValue(id, sync, settings) {
  const value = sync?.parameters?.[id];
  if (value != null) return value;
  const override = defaults.parameters[settings?.names?.[id]];
  return Number.isFinite(override) ? override : settings?.parameters?.[id] ?? 0;
}
// Engine time is measured in samples and Library audio time in seconds.
export function authoredGlide(ramp, from, to, start, samplesPerSecond) {
  const rate = ramp && (to > from ? ramp.up : ramp.down);
  if (!(rate > 0) || from === to) return null;
  const filter = ramp.type === "FilteringOverTime";
  if (!filter && ramp.type !== "SlewRate") return null;
  const seconds = filter ? rate : Math.abs(to - from) / rate;
  const duration = samplesPerSecond
    ? Math.max(1, (filter ? Math.round : Math.ceil)(seconds * samplesPerSecond))
    : seconds;
  return { from, to, start, end: start + duration, ...(filter ? { filter: true } : { curve: "Linear" }) };
}

// A Library edit can reverse a moving parameter while other glides carry on.
export function withParameterGlides(before, next, settings, now) {
  const actual = syncAt(before, now);
  const glides = {};
  const ids = new Set([...Object.keys(before.parameters), ...Object.keys(next.parameters), ...Object.keys(before.glides ?? {})]);
  for (const id of ids) {
    const to = parameterValue(id, next, settings);
    if (to === parameterValue(id, before, settings)) {
      if (before.glides?.[id]?.end > now) glides[id] = before.glides[id];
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
export function glideValue(g, t) {
  if (t >= g.end) return g.to;
  if (t <= g.start) return g.from;
  const u = (t - g.start) / (g.end - g.start);
  if (g.filter) return g.to + (g.from - g.to) * 200 ** -u;
  return g.from + (g.to - g.from) * shape(g.curve, u);
}
// The game sync in force at `t`: gliding parameters at the value reached.
export function syncAt(sync, t) {
  if (!sync?.glides) return sync;
  const parameters = { ...sync.parameters };
  for (const [id, g] of Object.entries(sync.glides)) parameters[id] = glideValue(g, t);
  return { groups: sync.groups, parameters };
}
// The switch a group is on: one set by hand, else the one its driving game
// parameter selects, else the caller's default.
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
export const hasGameSync = (id, nodes) =>
  stateChunks(nodes[id]).length > 0 || curves(nodes[id]).length > 0;

// Gain the game adds to one object right now: the offsets of the states it is
// in plus its game-parameter volume curves. This is what moves during play.
export function syncDb(id, nodes, sync, settings) {
  return groupDb(id, nodes, sync) + parameterDb(id, nodes, sync, settings);
}

export function groupDb(id, nodes, sync) {
  let db = 0;
  for (const chunk of stateChunks(nodes[id])) {
    const current = sync?.groups?.[chunk.ulStateGroupID] ?? NONE;
    for (const state of list(chunk.pStates?.AkState))
      if (state.ulStateID === current) db += stateDb(state);
  }
  return db;
}

export function parameterDb(id, nodes, sync, settings) {
  let db = 0;
  for (const curve of curves(nodes[id]))
    db += curveDb(curve, parameterValue(curve.RTPCID, sync, settings));
  return db;
}

export const mixedSync = (id, nodes) => stateChunks(nodes[id]).length > 0 && curves(nodes[id]).length > 0;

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
    const contribution = value => states.filter(state => state.ulStateID === (value ?? NONE)).reduce((sum, state) => sum + stateDb(state), 0);
    if (contribution(from) === contribution(to)) continue;
    if (!stateful) wait = chunk.eStateSyncType?.label ?? "Immediate";
    stateful = true;
    seconds = Math.max(seconds, transitionSeconds(group, from, to, settings));
  }
  return { db, wait, seconds: stateful ? seconds : 0.05 };
}

// A segment only carries its own tempo when it overrides its parent's.
export function meterOf(id, nodes) {
  const chain = ancestors(id, nodes).filter((k) => nodes[k].AkMeterInfo);
  const own = chain.find((k) => +nodes[k].AkMeterInfo.bMeterInfoFlag);
  const flagged = chain.some((k) => "bMeterInfoFlag" in nodes[k].AkMeterInfo);
  return nodes[own ?? (flagged ? chain.at(-1) : chain[0])]?.AkMeterInfo;
}

export function displayBpm(id, nodes) {
  const tempo = Number(meterOf(id, nodes ?? {})?.fTempo);
  return Number.isFinite(tempo) && tempo > 0 ? Math.round(tempo) : 0;
}

// Next musical boundary at or after `now`. `origin` is the audio-clock time
// of the segment's entry cue, where its bars, beats and grid start.
export function syncTime(wait, origin, meter, now) {
  const beat =
    ((60 / Number(meter?.fTempo)) * 4) / Number(meter?.uTimeSigBeatValue);
  let unit = 0,
    first = origin;
  if (wait === "NextBeat") unit = beat;
  if (wait === "NextBar") unit = beat * Number(meter?.uTimeSigNumBeatsBar);
  if (wait === "NextGrid") {
    unit = Number(meter?.fGridPeriod) / 1000;
    first += Number(meter?.fGridOffset) / 1000 || 0;
  }
  if (!(unit > 0) || !Number.isFinite(unit) || !Number.isFinite(first))
    return now;
  return Math.max(now, first + Math.ceil((now - first) / unit) * unit);
}

// Schedules gain moves on an AudioParam while remembering them, so a new move
// can start from wherever an earlier one has reached. Wwise moves volume
// transitions through linear gain, hence the linear ramps.
export class Fader {
  constructor(param, gain) {
    this.param = param;
    this.path = [[0, gain]];
    param.value = gain;
  }
  at(t) {
    const path = this.path;
    let i = path.length - 1;
    while (i > 0 && path[i][0] > t) i--;
    const [t0, v0] = path[i],
      next = path[i + 1];
    if (t <= t0 || !next) return v0;
    return v0 + ((next[1] - v0) * (t - t0)) / (next[0] - t0);
  }
  set(gain, now, start = now, seconds = 0) {
    start = Math.max(start, now);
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
  follow(points, now) {
    this.path = points;
    this.schedule(points, now);
  }
  schedule(path, now) {
    this.param.cancelScheduledValues(now);
    this.param.setValueAtTime(path[0][1], path[0][0]);
    for (let i = 1; i < path.length; i++)
      if (path[i][0] > path[i - 1][0])
        this.param.linearRampToValueAtTime(path[i][1], path[i][0]);
      else this.param.setValueAtTime(path[i][1], path[i][0]);
  }
}

// Which sub-track a switch track plays for the current game sync values.
// "-1" matches no clip: the track stays silent on a switch it has no part for.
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
export function followSwitches(takes, segment, nodes, sync, settings, pinned) {
  for (const track of segment?.tracks ?? []) {
    const take = switchTake(nodes[track.id], sync, settings);
    if (take !== undefined && !pinned?.[track.id]) takes[track.id] = take;
  }
  return takes;
}

// The state groups and game parameters that can change how this segment sounds.
export function syncControls(segment, nodes, settings) {
  const groups = new Map(),
    parameters = new Map();
  const name = (id, fallback) => settings?.names?.[id] ?? fallback + " " + id;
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
  function group(id, states, fallback) {
    if (!groups.has(id))
      groups.set(id, {
        id,
        name: name(id, "State group"),
        fallback,
        states: new Map(),
      });
    const entry = groups.get(id);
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
    for (const curve of curves(node))
      parameter(
        curve.RTPCID,
        list(curve.pRTPCMgr?.AkRTPCGraphPoint).map((p) => Number(p.From)),
      );
  }
  return {
    groups: [...groups.values()].map((g) => ({
      ...g,
      states: [...g.states].sort((a, b) => a[1].localeCompare(b[1])),
    })),
    parameters: [...parameters.values()],
  };
}
