// Decisions the Web Audio Player (public/engine.js) makes, as plain functions
// over plain data: where a clip plays within a voice, the gains objects take
// while game parameters glide, how a game sync change moves an object's
// faders, and a layer's static gain. No audio nodes here.
import {
  amplitude,
  groupDb,
  list,
  meterOf,
  parameterDb,
  syncAt,
  syncChange,
  syncTime,
} from "./wwise.js";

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

// Where clip `c` (from timing()) plays in a voice started `offset` seconds
// into a piece `pieceSeconds` long, from a recording `duration` seconds long:
// `at` seconds after the voice starts, from `startPos` in the recording, for
// `len` seconds (nothing when len <= 0). A clip stretched past either end of
// its recording `repeats` it, looping over the first `span` seconds; `skip`
// is how much of the clip the offset passed.
export function clipWindow(c, offset, duration, pieceSeconds) {
  const skip = Math.max(0, offset - c.at),
    pos = c.offset + skip;
  const span = Math.min(duration, c.source || duration),
    repeats =
      span > 0 &&
      c.source > 0 &&
      (c.offset < -0.001 || c.offset + c.length > c.source + 0.01);
  const startPos = repeats ? ((pos % span) + span) % span : Math.max(0, pos);
  const len = Math.min(
    c.length - skip,
    repeats ? Infinity : duration - startPos,
    pieceSeconds - Math.max(offset, c.at),
  );
  return { at: Math.max(0, c.at - offset), skip, startPos, len, repeats, span };
}

// The gain of object `id` from `now` while game parameters glide
// (sync.glides, times in context seconds), as [time, gain] points; null
// when no glide moves it.
export function glidePoints(id, nodes, settings, sync, now, pieces = 16) {
  const glides = Object.values(sync?.glides ?? {}),
    until = Math.max(now, ...glides.map((g) => g.end));
  if (until <= now) return null;
  const points = [];
  for (let k = 0; k <= pieces; k++) {
    const t = now + ((until - now) * k) / pieces;
    points.push([t, amplitude(parameterDb(id, nodes, syncAt(sync, t), settings))]);
  }
  return points.some(([, g]) => g !== points[0][1]) ? points : null;
}

// How a change of game sync from `before` to `next` at `now` moves object
// `id`'s faders on a voice of piece `voiceId` whose entry cue sounds at
// `origin` (context seconds). `state` says the object has a state fader of
// its own. Returns moves in order, each for fader "state" or "volume":
// { gain, start, seconds } to set (a state move waits for its group's sync
// point), or { path } to follow a glide.
export function syncMoves({
  id,
  voiceId,
  nodes,
  settings,
  before,
  next,
  now,
  origin,
  state,
  glidePath = (key, sync, t) => glidePoints(key, nodes, settings, sync, t),
}) {
  const moves = [];
  const move = (fader, change) => {
    if (change)
      moves.push({
        fader,
        gain: amplitude(change.db),
        start: syncTime(change.wait, origin, meterOf(voiceId, nodes), now),
        seconds: change.seconds,
      });
  };
  if (state) {
    const change = syncChange(id, nodes, { groups: before?.groups }, { groups: next?.groups }, settings);
    if (change) move("state", { ...change, db: groupDb(id, nodes, next) });
  }
  const path = glidePath(id, next, now);
  if (path) {
    moves.push({ fader: "volume", path });
    return moves;
  }
  const from = syncAt(before, now);
  const wasGliding = glidePath(id, before, now);
  if (state || wasGliding) {
    const db = parameterDb(id, nodes, next, settings);
    if (wasGliding || db !== parameterDb(id, nodes, from, settings))
      moves.push({ fader: "volume", gain: amplitude(db), start: now, seconds: 0.05 });
  } else move("volume", syncChange(id, nodes, from, next, settings));
  return moves;
}

// Layer gain before the user-controlled master: muted, soloed out, or the
// voice's inherited volume (none when custom) plus the layer's level.
export function layerGain(voice, id, { custom, levels = {}, mutes = [], solos = [] } = {}, nodes = {}) {
  if (mutes.includes(id) || (solos.length && !solos.includes(id))) return 0;
  return amplitude(
    (custom ? 0 : voice.inherited) + (levels[id] ?? authoredDb(id, nodes)),
  );
}
