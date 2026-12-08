// Undo and redo. Whatever changes the log's course (a pick, a game input, a
// reset, a loaded log) can be taken back: the log as it stood is kept as a
// saved log (music-session-log.js) with where the playhead was and the
// changes then scheduled, and undo returns to all three; a state in which a
// Finish had stopped the music comes back so. Setup, where a reset left the
// session, is kept as its start event and inputs, so a reset undone can be
// redone. Functions of the session `s`, whose `undos` and `redos` hold the
// states.
import { INVALID } from "./music-session-record.js";
import { readLog, writeLog } from "./music-session-log.js";
import { Schedule } from "./music-session-schedule.js";
import { copySync } from "./music-session-sync.js";
import { TOO_LONG } from "./music-session-run.js";
import { endingFinish, restart, standFinished } from "./music-session-playback.js";
import { toSetup } from "./music-session-transport.js";
import { endAudition } from "./music-session-audition.js";

const UNDOS = 100; // changes that can be taken back

function state(s) {
  if (!s.timeline) {
    const setup = { startEvent: s.startEvent, chosen: copySync(s.chosen) };
    return { setup, key: JSON.stringify(["setup", setup]) };
  }
  const changes = s.schedule.saved();
  return { log: writeLog(s), key: JSON.stringify([s.timeline.log, s.marks, changes]), at: s.timeline.time, changes, finished: !!s.finished };
}

// The state to keep before a change: the log as it stands, or null before
// there is one.
export const kept = (s) => (s.timeline ? state(s) : null);

// Keeps the state before a change (`before`, as kept() took it, when the
// change has been made since), which drops what could have been redone.
export function checkpoint(s, before = kept(s)) {
  if (!before) return;
  s.undos.push(before);
  if (s.undos.length > UNDOS) s.undos.shift();
  s.redos = [];
}

// Returns to the last state of `from` (undos or redos), keeping this one in
// `to`. Playing, it plays on from there, unless the music had finished there:
// then it stands finished, stopped, as it was. A state whose log no longer
// replays leaves both stacks as they were.
export function revert(s, from, to) {
  endAudition(s);
  const now = state(s),
    // The same log and the same changes scheduled: that step changed nothing.
    idle = (x) => x.key === now.key;
  let i = from.length - 1;
  while (i >= 0 && idle(from[i])) i--;
  if (i < 0) return void (from.length = 0);
  const x = from[i],
    playing = s.phase === "playing";
  if (x.setup) {
    toSetup(s);
    Object.assign(s, { startEvent: x.setup.startEvent, chosen: copySync(x.setup.chosen) });
    s.setupRoots();
  } else adopt(s, readLog(x.log, s));
  from.length = i;
  to.push(now);
  // A slider drag after this is a change of its own.
  s.lastGesture = null;
  if (x.setup) return;
  s.schedule = new Schedule(x.changes);
  s.position(x.at);
  const f = x.finished && endingFinish(s);
  if (f) return void standFinished(s, f);
  if (!playing) return;
  s.phase = "playing";
  s.moved = false;
  restart(s);
}

// Takes on a saved log, re-simulated, paused; the caller places the playhead.
// The log ends where its re-simulation does: at a Finish's exit cue, where
// this music data puts that before the saved end. A Library handoff's piece
// likewise comes up where the re-simulation has it, when that is no longer
// the saved time (a log saved under other music data, or by other engine
// rules): see handoffEntry. Only the handoff moves so; commands and picks keep
// their saved times (music-session-log.js). `bounded` limits the replay
// (music-session-run.js); a replay over its limit throws TOO_LONG, anything
// else that fails INVALID.
export function adopt(s, data, bounded = false) {
  endAudition(s);
  const before = s.startEvent;
  s.startEvent = data.startEvent;
  s.setupRoots();
  let d, handoff;
  try {
    const layers = new Map(data.layers.map(([i, total, audible]) => [i, { total, audible }]));
    const derive = (floor) => s.derive(data.commands, data.marks, data.head, { seed: data.seed, floor, layers, bounded });
    const saved = data.handoff,
      from = saved ? searchFrom(data) : 0;
    d = derive(from);
    const e = saved && handoffEntry(d.record.entries, saved, from);
    if (e && e !== d.record.entries[0]) d = derive(e.enteredAt);
    else if (!e && from < (saved?.entered ?? 0)) d = derive(saved.entered);
    const first = e && d.record.entries[0];
    handoff = first && first.enteredAt !== saved.entered
      ? { at: d.record.voice(first.voice)?.start ?? first.enteredAt, entered: first.enteredAt, segment: first.segmentId }
      : saved;
  } catch (cause) {
    s.startEvent = before;
    s.setupRoots();
    if (cause?.message === TOO_LONG) throw cause;
    throw Error(INVALID, { cause });
  }
  s.transportGen++;
  s.transitioning = false;
  s.host.halt();
  s.clear();
  Object.assign(s, {
    seed: data.seed,
    handoff,
    recorded: data.gameVersion ?? null,
    rules: data.engine ?? null,
    floor: handoff?.at ?? 0,
    chosen: copySync(data.chosen),
    marks: structuredClone(data.marks),
    head: d.tl.time,
    timeline: d.tl,
    record: d.record,
    library: null,
    phase: "paused",
    moved: true,
  });
  s.record.live = true;
  // A slider drag after this is not one of the log's, nor goes on one before it.
  s.lastGesture = null;
  s.gestures = data.commands.reduce((n, c) => Math.max(n, c.gesture ?? 0), s.gestures);
  s.base = s.clock();
  s.host.setBase(s.base);
}

// Where a handoff's piece is looked for: from the last start-up command (the
// start event, a start setting kept) logged at or before its saved entry. A
// start-up that ran unheard sets the start settings again once, and the piece
// is the first one entered from then on (music-session-start.js): one entered
// during that start-up is not it. A log that does not name its piece looks
// from the saved time on, as before the piece was saved.
function searchFrom(data) {
  const { entered, segment } = data.handoff;
  if (!segment) return entered;
  return data.commands.findLast((c) => c.at <= entered && (c.by === "start" || c.by === "keep"))?.at ?? 0;
}

// The entry that is a saved handoff's piece in a re-simulation recorded from
// `from` (searchFrom): the one entered at the saved time, if it is still that
// piece; else the first entry of the piece (`segment`) from `from` on, as the
// start found it (arrival: where the piece is entered, its audio starting at
// its pre-entry); else, where the log names no piece or the piece no longer
// comes up, the first entry from the saved time on. Null when there is none.
function handoffEntry(entries, saved, from) {
  const its = (e) => !saved.segment || e.segmentId === saved.segment;
  return (
    entries.find((e) => e.enteredAt === saved.entered && its(e)) ??
    (saved.segment && entries.find((e) => e.segmentId === saved.segment && e.enteredAt >= from)) ??
    entries.find((e) => e.enteredAt >= saved.entered) ??
    null
  );
}
