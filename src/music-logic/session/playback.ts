import { advanceRoute, cancelRoute } from "./route.ts";
import type { Epoch, PlaybackVoice } from "./voices.ts";
import type { Finish } from "./run.ts";
import type { MusicSession } from "./session.ts";
// Playback: which part of the simulation is heard, and when. The host has
// one clock; each epoch maps timeline time onto it (music-session-voices.ts).
// The run loop advances the timeline with that clock, makes the scheduled
// changes as they fall due, plays out a Finish, stops when
// nothing more will sound, and tells the host what to play and to load.
// None of this sends anything to the engine but the scheduled changes; audio
// never changes the simulation, and only a stall before anything sounds
// waits for it. Functions of the session `s`.
//
// A Finish has one source of truth, the log: finishOf (music-session-run.ts)
// says whether one stands for the piece playing. What playback keeps besides
// is only what the log cannot say:
//   s.finishing  the Finish latched while playing: from its preparation on,
//                the run loop no longer looks for the next piece, and the
//                audio of this epoch (s.epoch) plays its outro past the exit
//                cue where the simulation has stopped. Only playback knows
//                that sound is under way, and unfinish() needs it to let the
//                outro ring on when the Finish is given up.
//   s.parked     the playhead of a stopped session, which can be shown past
//                the exit cue (`shown`): the outro heard out.
// The Finish that stopped the music (finishedOf, s.finished) is derived from
// those and the log, so it holds however the session got there. The rules
// between these and the rest of playback's state: music-session-state.ts.
import { LEAD, MARGIN, RATE } from "../engine/engine.ts";
import { FINISH } from "./record.ts";
import { finishOf, picked } from "./run.ts";
import { comingUp } from "./view.ts";
import { hostSync } from "./sync.ts";
import { SOON, present } from "./voices.ts";
import { park, shownAt } from "./state.ts";

const AHEAD = 2 * RATE, // lookahead for loading audio
  STEPS = 16; // run-loop steps per tick at most

// The host's clock in samples since the session's base.
export function clock(s: MusicSession, now = s.clock()) {
  return Math.round((now - s.base) * RATE);
}

// An epoch {n, from, offset} putting timeline time `from` on playback `lead` from now.
export function epochAt(s: MusicSession, from: number, lead: number) {
  return { n: ++s.epochs, from, offset: clock(s) + lead - from };
}

// A new mapping of timeline time onto playback, `lead` from now.
export function newEpoch(s: MusicSession, lead = MARGIN, extra: Pick<Epoch, "skip"> = {}) {
  return { ...epochAt(s, s.timeline!.time, lead), lead, ...extra };
}

// A new stretch of playback from the timeline's time, `lead` from now: it
// waits for its first audio, and the playhead has moved no more.
export function stretch(s: MusicSession, lead?: number, extra?: Pick<Epoch, "skip">) {
  s.epoch = newEpoch(s, lead, extra);
  s.stalled = true;
  s.moved = false;
}

// Playback starts again from the timeline's time, once its first audio is ready.
export function restart(s: MusicSession, lead?: number, extra?: Pick<Epoch, "skip">) {
  stretch(s, lead, extra);
  tick(s);
}

export function tick(s: MusicSession, now = s.clock()) {
  if (s.phase !== "playing" || !s.timeline) return;
  s.safely(() => {
    const p = (s.p = clock(s, now));
    if (s.stalled) {
      // Nothing sounds yet: simulation time waits for the first audio.
      s.epoch!.offset = p + s.epoch!.lead - s.epoch!.from;
      if (!firstReady(s)) return;
      s.stalled = false;
    }
    run(s, p);
    if (s.phase === "playing") feedHost(s, p);
  });
}

// Whatever was sounding is dropped, with the listener's change held back: a
// seek, a stop, a branch elsewhere.
export function leave(s: MusicSession) {
  s.host.halt();
  Object.assign(s, { ringing: [], finishing: null, applied: null, told: null });
  s.schedule.release();
}

function run(s: MusicSession, p: number) {
  for (let k = 0; k < STEPS && s.phase === "playing"; k++) {
    const tl = s.timeline; // a branch replaces it
    let target = p - s.epoch!.offset;
    if (target <= tl!.time && tl!.next() === tl!.time) target = tl!.time + 1;
    const due = s.dueNext();
    if (due && s.finishing && target >= due.at && due.at < s.finishing.exitAt) {
      s.advanceTo(due.at);
      s.fire(due);
      continue;
    }
    if (s.finishing) {
      s.advanceTo(Math.min(target, s.finishing.exitAt));
      if (p >= s.finishing.endAt + s.epoch!.offset) finish(s);
      return;
    }
    const plan = exitPlan(s);
    if (due && target >= due.at && !(plan && plan.prep < due.at)) {
      s.advanceTo(due.at);
      s.fire(due);
      continue;
    }
    if (plan && tl!.time >= plan.prep) {
      s.finishing = plan;
      continue;
    }
    if (plan && tl!.time < plan.prep && target >= plan.prep) {
      s.advanceTo(plan.prep);
      continue;
    }
    s.advanceTo(target);
    advanceRoute(s);
    const next = exitPlan(s);
    if (next && tl!.time >= next.prep) continue;
    return stopIfIdle(s, p);
  }
}

// The Finish standing for the piece playing, up to its exit cue (the log
// ends there: music-session-run.ts), with when to prepare it: before the
// next piece is committed.
function exitPlan(s: MusicSession) {
  const f = finishOf(s, s.timeline!, s.record!, (e) => s.selectedOf(e));
  if (!f) return null;
  // Decided before anything that would follow is committed.
  const follow = f.voices.filter(x => x.id !== f.voice && !x.silent && x.entryAt >= f.exitAt).map(x => x.start);
  // LEAD: the engine commits nothing earlier than that before it sounds.
  const prep = Math.min(f.exitAt, ...follow) - LEAD;
  return { index: f.index, voice: f.voice, exitAt: f.exitAt, endAt: f.endAt, prep };
}

// A Finish given up: what it was playing out rings on and the music goes on.
export function unfinish(s: MusicSession) {
  const f = s.finishing;
  if (!f) return;
  s.finishing = null;
  if (s.timeline!.time < f.exitAt) return;
  const old = present(s.timeline!.engine.voices(), s.epoch!, { cut: f, floor: s.floor });
  s.ringing.push(...old);
  s.epoch = newEpoch(s, MARGIN, { skip: new Set(old.map((r) => r.id.slice(r.id.indexOf(":") + 1))) });
}

function finish(s: MusicSession) {
  const f = s.finishing;
  if (!f) return;
  s.finishing = null;
  s.host.halt();
  s.ringing = [];
  standFinished(s, f);
  s.note("event", "Finished");
}

// The Finish the log ends at, where the timeline stands at the end of the log
// (its exit cue): { index, voice, exitAt, endAt }, or null.
export function endingFinish(s: MusicSession) {
  const tl = s.timeline;
  if (!tl || tl.time !== s.head) return null;
  const f = finishOf(s, tl, s.record!, picked);
  return f && f.exitAt === s.head ? { index: f.index, voice: f.voice, exitAt: f.exitAt, endAt: f.endAt } : null;
}

// The Finish that stopped the music: the log ends at its exit cue, and the
// session is stopped there with the playhead shown past that cue, the outro
// heard out (as finish() leaves it). A playhead put at the exit cue itself
// (a seek into the outro) still has the outro to play. Null otherwise.
export function finishedOf(s: MusicSession) {
  const p = s.parked;
  if (s.phase !== "stopped" || s.trial || s.finishing || !p) return null;
  const f = endingFinish(s),
    e = f && s.entries[f.index];
  if (!e || p.index !== f.index) return null;
  return shownAt(p) > s.record!.secondsAt(e, f.exitAt) ? f : null;
}

// Stops the music as a Finish `f` ending the log leaves it: on the piece's
// row, shown at its end; play starts the piece again.
export function standFinished(s: MusicSession, f: Finish) {
  s.phase = "stopped";
  park(s, f.index, 0, s.entries[f.index]?.duration ?? 0);
}

// Stops when the music lane has nothing more to play and the game nothing
// more to do.
function stopIfIdle(s: MusicSession, p: number) {
  const lane = s.musicLane();
  if ((lane && !lane.idle) || s.timeline!.next() != null) return;
  if (voicesNow(s).some((r) => r.stopAt > p)) return;
  leave(s);
  s.phase = "stopped";
  const i = Math.max(0, s.entries.length - 1),
    e = s.entries[i];
  park(s, i, 0, e?.endPos ?? e?.duration ?? 0);
  if (s.route) cancelRoute(s,"Route ended early: the playlist ended.");
  s.note("event", "Nothing more to play");
}

// ── The host ─────────────────────────────────────────────────────────────
function voicesNow(s: MusicSession) {
  return [...s.ringing, ...present(s.timeline!.engine.voices(), s.epoch!, { cut: s.finishing, floor: s.floor })];
}

function firstReady(s: MusicSession) {
  const t = s.timeline!.time + s.epoch!.offset,
    first = voicesNow(s).filter((r) => r.start < t + SOON + MARGIN && r.stopAt > t);
  if (!first.length) return true;
  s.host.want(first);
  return first.every((r) => s.host.ready(r));
}

export function feedHost(s: MusicSession, p = (s.p = clock(s))) {
  s.ringing = s.ringing.filter((r: PlaybackVoice) => r.stopAt > p);
  s.host.sync(voicesNow(s), p);
  // Glides are in simulation time: a new stretch of playback sends them again.
  const sync = s.timeline!.engine.gameSync(),
    key = JSON.stringify([sync, sync.glides && s.epoch!.n]);
  if (key !== s.told) {
    const immediate = s.told == null;
    s.told = key;
    s.host.gameSync(hostSync(sync, s.epoch!.offset), { immediate });
  }
  lookahead(s);
  prewarm(s);
}

// Loading starts early: everything but new listener input is predictable,
// the changes already scheduled included.
function lookahead(s: MusicSession) {
  const tl = s.timeline,
    cut = s.finishing,
    key = JSON.stringify([s.epoch!.n, tl!.applied, tl!.length, cut?.exitAt, s.schedule.preview()]),
    previous = s.memo.lookahead;
  if (previous?.key === key && tl!.time >= previous.time && tl!.time < previous.time + RATE / 2) return;
  s.memo.lookahead = { key, time: tl!.time };
  const until = Math.min(cut?.exitAt ?? Infinity, tl!.time + AHEAD),
    ahead = until > tl!.time ? tl!.preview(s.schedule.preview(until, tl!.time), { until }).voices : [];
  const want = present(ahead, s.epoch!, { cut, floor: s.floor });
  s.host.want(want);
}

// What the music system says comes next is decoded ahead: the pieces a
// preview starts on the way to the next track, where the log does not go on
// already and no Finish ends the music. A change of plan takes the old
// guess's audio with it, and what was decoded for options pointed at.
function prewarm(s: MusicSession) {
  const e = s.entries[s.at().index];
  if (!e) return;
  // Only while playing: a Finish that stopped the music is not in question.
  const ends = s.finishing || (s.selectedOf(e) === FINISH && s.hasFinish(e)),
    next = ends || s.entries[e.index + 1] ? null : comingUp(s, e),
    key = next ? next.key : "";
  if (key === s.memo.prewarm) return;
  const fresh = s.memo.prewarm !== undefined;
  s.memo.prewarm = key;
  s.host.prewarm((next?.voices ?? []).map((v: PlaybackVoice) => ({ segment: v.segment, takes: v.takes, offset: v.offset })));
  if (fresh && s.considered?.length) s.consider(null);
}
