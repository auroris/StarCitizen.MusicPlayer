// The transport: start, play and pause, stop, reset and seek. Starting,
// resuming and pausing wait for the host; a newer transport action
// supersedes one still waiting (music-session-state.ts). Functions of the
// session `s`.
import type { MusicSession } from "./session.ts";
import type { GameSync } from "../../audio/wwise.ts";
import { MARGIN, REVISION, type EngineCommand } from "../engine/engine.ts";
import { impliedSync } from "../advisor.ts";
import { arrival, handoffStart, startCommands, startPlan } from "./start.ts";
import { Schedule } from "./schedule.ts";
import { copySync } from "./sync.ts";
import { endingFinish, leave, newEpoch, restart, standFinished, stretch, tick } from "./playback.ts";
import { spans } from "./view.ts";
import { endAudition } from "./audition.ts";
import { park, settled, supersede, wait } from "./state.ts";

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

// Starts the music: from the start event and settings, or (`start`, from
// libraryStart) where a Library piece comes up.
export async function begin(s: MusicSession, start?: { event: number; segmentId: number; sync: GameSync; exactTarget?: number; direct?: boolean }) {
  endAudition(s);
  if (start) {
    reset(s);
    // Supersedes a start still activating (reset leaves setup alone).
    supersede(s);
    s.startEvent = start.event;
    s.chosen = copySync(start.sync);
    s.setupRoots();
    s.setupState = copySync(start.sync);
    s.library = { segmentId: start.segmentId, sync: copySync(start.sync) };
  }
  if (s.phase !== "setup" || s.startEvent == null || s.awaiting) return;
  const gen = wait(s, "start");
  try {
    await s.host.activate();
    if (gen !== s.transportGen || s.phase !== "setup") return;
    s.active = true;
    s.safely(() => open(s, Math.floor(s.random() * 4294967296) >>> 0, start?.exactTarget, start?.direct));
  } finally {
    settled(s, gen);
  }
}

// A new log from the start, with its start-up planned (music-session-start.ts).
function open(s: MusicSession, seed: number, exactTarget?: number, direct = false) {
  if (s.startEvent == null) return;
  const start = { catalog: s.catalog, nodes: s.nodes, event: s.startEvent, root: s.musicRoot },
    sync = s.library ? impliedSync(s.library.segmentId, s.nodes, s.library.sync, s.settings) : s.setupState,
    commands = startCommands(s.startEvent, sync),
    mine = s.library ? commands[1].groups : s.chosen.groups,
    found = s.library && !direct ? handoffStart(start, seed, commands, mine, s.library.segmentId) : null,
    force = (direct || found?.missed) && exactTarget != null && s.library && s.musicRoot != null,
    playback: readonly EngineCommand[] = force
      ? [commands[1], { type: "startPiece", by: "start", root: s.musicRoot!, target: exactTarget!, segment: s.library!.segmentId }]
      : commands,
    plan = force ? { keeps: [], hidden: null } : found?.plan ?? startPlan(start, seed, commands, mine),
    at = found ? (found.at == null || found.entered == null ? null : { at: found.at, entered: found.entered, segment: found.segment }) : plan.hidden != null ? arrival(start, seed, commands, plan) : null;
  s.clear();
  s.undos = [];
  s.redos = [];
  s.schedule = new Schedule(plan.keeps);
  s.seed = found?.seed ?? seed;
  s.recorded = s.gameVersion || null;
  s.rules = REVISION;
  s.handoff = at ? { at: at.at, entered: at.entered, segment: at.segment } : null;
  s.floor = s.handoff?.at ?? 0;
  s.timeline = s.newTimeline(s.seed);
  s.record = s.newRecord({ live: true });
  s.phase = "playing";
  s.base = s.clock();
  s.host.setBase(s.base);
  s.note("event", "Started: " + s.eventLabel(s.startEvent));
  if (found?.missed && !force) s.note("segment", "The chosen piece did not come up; playing from the top");
  for (const c of playback) s.apply(c);
  if (s.handoff) reach(s, s.handoff.at);
  s.epoch = newEpoch(s, s.handoff ? MARGIN : 0);
  // What falls due at the start happens before the first voices are looked
  // at; a handoff's piece is an entry from the first moment, though its
  // pre-entry is still to be heard.
  if (s.handoff) reach(s, s.handoff.entered + 1);
  else if (s.timeline.next() === s.timeline.time) s.advanceTo(s.timeline.time + 1);
  s.stalled = true;
  tick(s);
}

// Advances to T, making the scheduled changes that fall due on the way.
function reach(s: MusicSession, T: number) {
  for (let d; (d = s.dueNext()) && d.at <= T; ) {
    s.advanceTo(d.at);
    s.fire(d);
  }
  s.advanceTo(T);
}

export async function playPause(s: MusicSession) {
  // Play during an audition goes back to the log.
  if (s.trial) {
    const resumes = s.trial.resume;
    endAudition(s, false);
    if (resumes) return;
  }
  if (s.phase === "setup") return begin(s);
  if (s.phase === "playing") return pause(s);
  // A start under way is not made twice; a pause under way (the host still
  // suspending) gives way to this play, as any newer transport action does.
  if (s.awaiting === "start") return;
  const from = s.phase;
  const gen = wait(s, "start");
  try {
    if (from === "paused" && s.active) await s.host.resume();
    else await s.host.activate();
    s.active = true;
    if (gen !== s.transportGen || s.phase !== from) return;
    s.safely(() => {
      if (from === "stopped") {
        const at = s.parked ?? { index: Math.max(0, s.at().index), seconds: 0 },
          e = s.entries[at.index];
        leave(s);
        if (e) s.position(s.entryTime(e, at.seconds));
        s.parked = null;
        s.moved = true;
      }
      if (s.moved) {
        s.host.halt();
        stretch(s);
      }
      s.phase = "playing";
      tick(s);
    });
  } finally {
    settled(s, gen);
  }
}

export async function pause(s: MusicSession) {
  if (s.trial) s.trial.resume = false;
  endAudition(s);
  if (s.phase !== "playing" && !s.awaiting) return;
  const gen = wait(s, "pause");
  if (s.phase === "playing") s.phase = "paused";
  try {
    await s.host.suspend();
  } finally {
    settled(s, gen);
  }
}

// Stops at the start of the entry playing; play starts it again.
export function stop(s: MusicSession) {
  endAudition(s, false);
  if (s.phase === "setup") {
    if (s.awaiting) supersede(s);
    return;
  }
  supersede(s);
  const at = s.parked ?? s.at(),
    index = Math.max(0, at.index);
  leave(s);
  s.host.forget?.();
  if (s.active) Promise.resolve(s.host.resume?.()).catch(() => {});
  s.phase = "stopped";
  park(s, index);
  const e = s.entries[index];
  if (e) s.safely(() => s.position(s.entryTime(e, 0)));
}

// Clears the log back to the situation the listener set, as one undo step.
export function reset(s: MusicSession) {
  endAudition(s);
  if (s.phase === "setup") return;
  s.step("reset");
  toSetup(s);
}
// Back to setup, the log gone (a reset, or one redone: music-session-undo.ts).
export function toSetup(s: MusicSession) {
  supersede(s);
  s.host.halt();
  s.host.forget?.();
  if (s.active) Promise.resolve(s.host.resume?.()).catch(() => {});
  s.clear();
  s.library = null;
  s.phase = "setup";
  s.setupState = s.setupSync();
}

export function seek(s: MusicSession, index: number, seconds = 0) {
  endAudition(s);
  const e = s.entries[index];
  if (!e || s.phase === "setup") return;
  seconds = clamp(Number(seconds) || 0, 0, e.duration);
  s.safely(() => {
    leave(s);
    const T = s.entryTime(e, seconds);
    s.position(T);
    // A Finish ends the log at its exit cue: the outro is not sought into,
    // and its end is where the music stands finished, as if played out.
    if (s.timeline!.time < T) {
      const f = endingFinish(s);
      if (f?.index === index && seconds >= e.duration) return standFinished(s, f);
      seconds = s.record!.secondsAt(e, s.timeline!.time);
    }
    playFrom(s, index, seconds);
  });
}

// Seeks to a time on the whole log's seek bar.
export function seekLog(s: MusicSession, seconds: number) {
  const list = spans(s);
  if (!list.length) return;
  const t = list[0].start + Math.max(0, Number(seconds) || 0);
  let index = 0;
  while (index + 1 < list.length && t >= list[index + 1].start) index++;
  seek(s, index, t - list[index].zero);
}

// After the playhead moved to `seconds` into entry `index`: playing, it is
// heard from there; otherwise from there on the next play.
export function playFrom(s: MusicSession, index: number, seconds: number | undefined) {
  if (s.phase === "playing") return restart(s);
  s.moved = true;
  if (s.phase === "stopped") park(s, index, seconds);
}
