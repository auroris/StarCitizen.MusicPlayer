// Playback: which part of the simulation is heard, and when. The host has
// one clock; each epoch maps timeline time onto it (music-session-voices.js).
// The run loop advances the timeline with that clock, makes the scheduled
// changes as they fall due, plays out a Hold loop or a Finish, stops when
// nothing more will sound, and tells the host what to play and to load.
// None of this sends anything to the engine but the scheduled changes; audio
// never changes the simulation, and only a stall before anything sounds
// waits for it. Functions of the session `s`.
import { LEAD, MARGIN, RATE } from "./music-engine.js";
import { FINISH } from "./music-session-record.js";
import { hostSync, noChange } from "./music-session-sync.js";
import { present } from "./music-session-voices.js";

const AHEAD = 2 * RATE, // lookahead for loading audio
  WARM = 12, // options whose first pieces are decoded ahead
  STEPS = 16; // run-loop steps per tick at most

// The host's clock in samples since the session's base.
export function clock(s, now = s.clock()) {
  return Math.round((now - s.base) * RATE);
}

// A new mapping of timeline time onto playback, `lead` from now.
export function newEpoch(s, lead = MARGIN, extra = {}) {
  const t = s.timeline.time;
  return { n: ++s.epochs, from: t, offset: clock(s) + lead - t, lead, ...extra };
}

// Playback starts again from the timeline's time, once its first audio is ready.
export function restart(s, lead, extra) {
  s.epoch = newEpoch(s, lead, extra);
  s.stalled = true;
  tick(s);
}

export function tick(s, now = s.clock()) {
  if (s.phase !== "playing" || !s.timeline) return;
  s.safely(() => {
    const p = (s.p = clock(s, now));
    if (s.stalled) {
      // Nothing sounds yet: simulation time waits for the first audio.
      s.epoch.offset = p + s.epoch.lead - s.epoch.from;
      if (!firstReady(s)) return;
      s.stalled = false;
    }
    run(s, p);
    if (s.phase === "playing") feedHost(s, p);
  });
}

// Whatever was sounding is dropped, with the listener's change held back: a
// seek, a stop, a branch elsewhere.
export function leave(s) {
  s.host.halt();
  Object.assign(s, { ringing: [], loop: null, finishing: null, finished: null, applied: null, told: null });
  s.schedule.release();
}

function run(s, p) {
  for (let k = 0; k < STEPS && s.phase === "playing"; k++) {
    const tl = s.timeline; // a branch replaces it
    let target = p - s.epoch.offset;
    if (target <= tl.time && tl.next() === tl.time) target = tl.time + 1;
    // A scheduled change comes first where it falls inside the piece a loop
    // or a finish is playing out.
    const due = s.dueNext(),
      inside = s.loop ?? s.finishing;
    if (due && inside && target >= due.at && due.at < inside.exitAt) {
      s.advanceTo(due.at);
      s.fire(due);
      continue;
    }
    if (s.loop) {
      if (target < s.loop.exitAt) return s.advanceTo(target);
      s.advanceTo(s.loop.exitAt);
      loopBack(s);
      continue;
    }
    if (s.finishing) {
      s.advanceTo(Math.min(target, s.finishing.exitAt));
      if (p >= s.finishing.endAt + s.epoch.offset) finish(s);
      return;
    }
    const plan = exitPlan(s);
    if (due && target >= due.at && !(plan && plan.prep < due.at)) {
      s.advanceTo(due.at);
      s.fire(due);
      continue;
    }
    if (plan && tl.time >= plan.prep && tl.time < plan.exitAt) {
      prepare(s, plan);
      continue;
    }
    if (plan && tl.time < plan.prep && target >= plan.prep) {
      s.advanceTo(plan.prep);
      continue;
    }
    s.advanceTo(target);
    const next = exitPlan(s);
    if (next && tl.time >= next.prep && tl.time < next.exitAt) continue;
    return stopIfIdle(s, p);
  }
}

// Whether the piece playing ends the music at its exit cue (Finish) or
// comes round again (Hold), decided a second before.
function exitPlan(s) {
  const lane = s.musicLane();
  if (!lane?.cur || lane.pending) return null;
  const voices = s.timeline.engine.voices(),
    v = voices.find((x) => x.id === lane.cur),
    e = v && s.record.owner(v.id);
  if (!e || v.kind !== "segment" || e.voice !== v.id) return null;
  const sel = s.selectedOf(e),
    kind = sel === FINISH && s.hasFinish(e) ? "finish" : sel == null && s.mode === "wait" && v.exitAt > v.entryAt ? "hold" : null;
  if (!kind) return null;
  // Decided before anything that would follow is committed.
  const follow = voices.filter((x) => x.id !== v.id && !x.silent && x.entryAt >= v.exitAt).map((x) => x.start);
  const prep = Math.min(v.exitAt, ...follow) - LEAD;
  return { kind, entry: e, voice: v.id, entryAt: v.entryAt, exitAt: v.exitAt, endAt: v.endAt, prep };
}

function prepare(s, plan) {
  const { voice, entryAt, exitAt, endAt, entry } = plan;
  if (plan.kind === "finish") return void (s.finishing = { voice, exitAt, endAt, index: entry.index });
  // The piece's entry cue lands on its exit cue: the next epoch is laid out
  // now so the host can schedule it.
  s.loop = {
    voice,
    entryAt,
    exitAt,
    voices: s.timeline.stateAt(entryAt).voices(),
    epoch: { n: ++s.epochs, from: entryAt, offset: s.epoch.offset + exitAt - entryAt, lead: 0, only: new Set([voice]) },
  };
}

// Hold: back to the entry cue. Inputs the listener changed during the piece
// are applied again at the loop start, so a loop never undoes them.
function loopBack(s) {
  const L = s.loop;
  s.loop = null;
  const plan = exitPlan(s);
  if (plan?.kind !== "hold" || plan.voice !== L.voice) return;
  s.ringing.push(...present(s.timeline.engine.voices(), s.epoch, { cut: L, floor: s.floor }));
  const inputs = s.timeline.log.filter((c) => c.by === "input" && c.at > L.entryAt && c.at <= L.exitAt);
  if (inputs.length) {
    const want = { groups: {}, parameters: {} };
    for (const c of inputs) {
      Object.assign(want.groups, c.groups);
      Object.assign(want.parameters, c.parameters);
    }
    s.branch(L.entryAt);
    const now = s.timeline.engine.gameSync(),
      diff = { groups: {}, parameters: {} };
    for (const key of ["groups", "parameters"])
      for (const [id, value] of Object.entries(want[key])) if ((now[key][id] ?? null) !== value) diff[key][id] = value;
    if (!noChange(diff)) s.apply({ type: "setGameSync", ...diff, by: "input" });
  } else s.timeline.seek(L.entryAt);
  s.epoch = L.epoch;
}

// A Finish given up: what it was playing out rings on and the music goes on.
export function unfinish(s) {
  const f = s.finishing;
  s.finishing = null;
  if (s.timeline.time < f.exitAt) return;
  const old = present(s.timeline.engine.voices(), s.epoch, { cut: f, floor: s.floor });
  s.ringing.push(...old);
  s.epoch = newEpoch(s, MARGIN, { skip: new Set(old.map((r) => r.id.slice(r.id.indexOf(":") + 1))) });
}

function finish(s) {
  const f = s.finishing;
  s.finishing = null;
  s.finished = f;
  s.host.halt();
  s.ringing = [];
  s.phase = "stopped";
  s.parked = { index: f.index, seconds: 0, shown: s.entries[f.index]?.duration ?? 0 };
  s.note("event", "Finished");
}

// Stops when the music lane has nothing more to play and the game nothing
// more to do.
function stopIfIdle(s, p) {
  const lane = s.musicLane();
  if ((lane && !lane.idle) || s.timeline.next() != null) return;
  if (voicesNow(s).some((r) => r.stopAt > p)) return;
  leave(s);
  s.phase = "stopped";
  const i = Math.max(0, s.entries.length - 1),
    e = s.entries[i];
  s.parked = { index: i, seconds: 0, shown: e?.endPos ?? e?.duration ?? 0 };
  s.note("event", "Nothing more to play");
}

// ── The host ─────────────────────────────────────────────────────────────
function voicesNow(s) {
  const cut = s.finishing ?? s.loop;
  const out = [...s.ringing, ...present(s.timeline.engine.voices(), s.epoch, { cut, floor: s.floor })];
  if (s.loop) out.push(...present(s.loop.voices, s.loop.epoch, { floor: s.floor }));
  return out;
}

function firstReady(s) {
  const t = s.timeline.time + s.epoch.offset,
    first = voicesNow(s).filter((r) => r.start < t + LEAD + MARGIN && r.stopAt > t);
  if (!first.length) return true;
  s.host.want(first);
  return first.every((r) => s.host.ready(r));
}

export function feedHost(s, p = (s.p = clock(s))) {
  s.ringing = s.ringing.filter((r) => r.stopAt > p);
  s.host.sync(voicesNow(s), p);
  // Glides are in simulation time: a new stretch of playback sends them again.
  const sync = s.timeline.engine.gameSync(),
    key = JSON.stringify([sync, sync.glides && s.epoch.n]);
  if (key !== s.told) {
    const immediate = s.told == null;
    s.told = key;
    s.host.gameSync(hostSync(sync, s.epoch.offset), { immediate });
  }
  lookahead(s);
  prewarm(s);
}

// Loading starts early: everything but new listener input is predictable,
// the changes already scheduled included.
function lookahead(s) {
  const tl = s.timeline,
    cut = s.finishing ?? s.loop,
    until = cut ? cut.exitAt : tl.time + AHEAD,
    ahead = until > tl.time ? tl.preview(s.schedule.preview(until), { until }).voices : [];
  const want = present(ahead, s.epoch, { cut, floor: s.floor });
  if (s.loop) want.push(...present(s.loop.voices, s.loop.epoch, { floor: s.floor }));
  s.host.want(want);
}

// The first pieces each option on offer would start, in the order shown.
function prewarm(s) {
  const tl = s.timeline,
    e = s.entries[s.at().index];
  if (!e) return;
  const held = s.schedule.pickFor(e.index),
    key = JSON.stringify([e.id, tl.length, held, tl.engine.gameSync()]);
  if (key === s.memo.prewarm) return;
  s.memo.prewarm = key;
  const items = [],
    seen = new Set();
  // A pick held back first, then the best-ranked few: every way on is listed.
  const likely = [...new Set([held, ...e.shortlist.map((c) => c.id)])].filter(Boolean).slice(0, WARM);
  for (const id of likely) {
    const c = e.choices.get(id);
    if (!c) continue;
    const p = tl.engine.preview([{ type: "setGameSync", groups: Object.fromEntries(c.changes) }], { until: tl.time + 1 });
    const plan = p.notes.find((n) => n.kind === "transitionPlanned" && n.root === s.musicRoot);
    for (const id of plan?.voices ?? []) {
      const v = p.voices.find((x) => x.id === id);
      const k = v && JSON.stringify([v.segment, v.takes]);
      if (!v || v.silent || seen.has(k)) continue;
      seen.add(k);
      items.push({ segment: v.segment, takes: v.takes });
    }
  }
  s.host.prewarm(items);
}
