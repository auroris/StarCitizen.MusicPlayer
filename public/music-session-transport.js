// The transport: start, play and pause, stop, reset and seek. Starting and
// resuming wait for the host to activate; a newer transport action
// supersedes one still waiting (transportGen). Functions of the session `s`.
import { MARGIN, REVISION } from "./music-engine.js";
import { impliedSync } from "./music-advisor.js";
import { arrival, handoffStart, startCommands, startPlan } from "./music-session-start.js";
import { Schedule } from "./music-session-schedule.js";
import { copySync } from "./music-session-sync.js";
import { endingFinish, leave, newEpoch, restart, standFinished, tick } from "./music-session-playback.js";
import { spans } from "./music-session-view.js";
import { endAudition } from "./music-session-audition.js";

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// Starts the music: from the start event and settings, or (`start`, from
// libraryStart) where a Library piece comes up.
export async function begin(s, start) {
  endAudition(s);
  if (start) {
    reset(s);
    // Supersedes a start still activating (reset leaves setup alone).
    s.transportGen++;
    s.transitioning = false;
    s.startEvent = start.event;
    s.chosen = copySync(start.sync);
    s.setupRoots();
    s.setupState = copySync(start.sync);
    s.library = { segmentId: start.segmentId, sync: copySync(start.sync) };
  }
  if (s.phase !== "setup" || !s.startEvent || s.transitioning) return;
  s.transitioning = "starting";
  const gen = ++s.transportGen;
  try {
    await s.host.activate();
    if (gen !== s.transportGen || s.phase !== "setup") return;
    s.active = true;
    s.safely(() => open(s, Math.floor(s.random() * 4294967296) >>> 0));
  } finally {
    if (gen === s.transportGen) s.transitioning = false;
  }
}

// A new log from the start, with its start-up planned (music-session-start.js).
function open(s, seed) {
  const start = { catalog: s.catalog, nodes: s.nodes, event: s.startEvent, root: s.musicRoot },
    sync = s.library ? impliedSync(s.library.segmentId, s.nodes, s.library.sync, s.settings) : s.setupState,
    commands = startCommands(s.startEvent, sync),
    mine = s.library ? commands[1].groups : s.chosen.groups,
    found = s.library ? handoffStart(start, seed, commands, mine, s.library.segmentId) : null,
    plan = found?.plan ?? startPlan(start, seed, commands, mine),
    at = found ? (found.missed ? null : found) : plan.hidden != null ? arrival(start, seed, commands, plan) : null;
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
  if (found?.missed) s.note("segment", "The chosen piece did not come up; playing from the top");
  for (const c of commands) s.apply(c);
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
function reach(s, T) {
  for (let d; (d = s.dueNext()) && d.at <= T; ) {
    s.advanceTo(d.at);
    s.fire(d);
  }
  s.advanceTo(T);
}

export async function playPause(s) {
  // Play during an audition goes back to the log.
  if (s.trial) {
    const resumes = s.trial.resume;
    endAudition(s);
    if (resumes) return;
  }
  if (s.phase === "setup") return begin(s);
  if (s.phase === "playing") return pause(s);
  if (s.transitioning) return;
  const from = s.phase;
  s.transitioning = "starting";
  const gen = ++s.transportGen;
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
        s.epoch = newEpoch(s);
        s.stalled = true;
        s.moved = false;
      }
      s.phase = "playing";
      tick(s);
    });
  } finally {
    if (gen === s.transportGen) s.transitioning = false;
  }
}

export async function pause(s) {
  if (s.trial) s.trial.resume = false;
  endAudition(s);
  if (s.phase !== "playing" && !s.transitioning) return;
  const gen = ++s.transportGen;
  s.transitioning = true;
  if (s.phase === "playing") s.phase = "paused";
  try {
    await s.host.suspend();
  } finally {
    if (gen === s.transportGen) s.transitioning = false;
  }
}

// Stops at the start of the entry playing; play starts it again.
export function stop(s) {
  endAudition(s);
  if (s.phase === "setup") {
    if (s.transitioning) {
      s.transportGen++;
      s.transitioning = false;
    }
    return;
  }
  s.transportGen++;
  s.transitioning = false;
  const at = s.parked ?? s.at(),
    index = Math.max(0, at.index);
  leave(s);
  Promise.resolve(s.host.resume?.()).catch(() => {});
  s.phase = "stopped";
  s.parked = { index, seconds: 0 };
  const e = s.entries[index];
  if (e) s.safely(() => s.position(s.entryTime(e, 0)));
}

// Clears the log back to the situation the listener set, as one undo step.
export function reset(s) {
  endAudition(s);
  if (s.phase === "setup") return;
  s.checkpoint();
  toSetup(s);
}
// Back to setup, the log gone (a reset, or one redone: music-session-undo.js).
export function toSetup(s) {
  s.transportGen++;
  s.transitioning = false;
  s.host.halt();
  Promise.resolve(s.host.resume?.()).catch(() => {});
  s.clear();
  s.library = null;
  s.phase = "setup";
  s.setupState = s.setupSync();
}

export function seek(s, index, seconds = 0) {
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
    if (s.timeline.time < T) {
      const f = endingFinish(s);
      if (f?.index === index && seconds >= e.duration) return standFinished(s, f);
      seconds = s.record.secondsAt(e, s.timeline.time);
    }
    playFrom(s, index, seconds);
  });
}

// Seeks to a time on the whole log's seek bar.
export function seekLog(s, seconds) {
  const list = spans(s);
  if (!list.length) return;
  const t = list[0].start + Math.max(0, Number(seconds) || 0);
  let index = 0;
  while (index + 1 < list.length && t >= list[index + 1].start) index++;
  seek(s, index, t - list[index].zero);
}

// After the playhead moved to `seconds` into entry `index`: playing, it is
// heard from there; otherwise from there on the next play.
export function playFrom(s, index, seconds) {
  if (s.phase === "playing") return restart(s);
  s.moved = true;
  if (s.phase === "stopped") s.parked = { index, seconds };
}
