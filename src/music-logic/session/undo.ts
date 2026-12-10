import type { SavedLog, Layers, Handoff, SessionEntry } from "../../../types/music-session.d.ts";
import type { MusicSession } from "./session.ts";
// Undo and redo. Whatever changes the log's course (a pick, a game input, a
// reset, a loaded log) can be taken back: the log as it stood is kept as a
// saved log (music-session-log.ts) with where the playhead was and the
// changes then scheduled, and undo returns to all three; a state in which a
// Finish had stopped the music comes back so. Setup, where a reset left the
// session, is kept as its start event and inputs, so a reset undone can be
// redone. Functions of the session `s`, whose `undos` and `redos` hold the
// states.
//
// Every path that changes the log goes through step() before it changes
// anything, naming itself; STEPS says, in this one place, which paths are an
// undo step of their own.
import { INVALID } from "./record.ts";
import { logData, readLog } from "./log.ts";
import { Schedule } from "./schedule.ts";
import { copySync } from "./sync.ts";
import { TOO_LONG } from "./run.ts";
import { endingFinish, restart, standFinished } from "./playback.ts";
import { toSetup } from "./transport.ts";
import { endAudition } from "./audition.ts";
import { supersede } from "./state.ts";

const UNDOS = 100; // changes that can be taken back

// The paths that change the log, and whether each is an undo step:
//   true       a step of its own
//   "gesture"  a step, but for the further commands of one slider drag
//              (`gesture`), which go with its first
//   false      no step: the change belongs to another, and undo takes it
//              back with that one
const STEPS = {
  // A Game Input edit (music-session-inputs.ts), its inputs as set
  // (s.chosen) with it.
  input: "gesture",
  // A way on picked (music-session-picks.ts); one held back for the last
  // decision point that turns out not to be is still the one step.
  pick: true,
  route: true,
  // A change held back cancelled, wholly or one input of it (cancelHeld).
  cancel: true,
  // One of the listener's events taken out of the log (music-session-remove.ts).
  remove: true,
  // The log cleared back to setup (music-session-transport.ts).
  reset: true,
  // A saved log loaded: kept as the state before it (`before`), as that is
  // only known to be a step once the log has loaded.
  load: true,
  // What is held back timed again by the Changes apply setting
  // (setInputTiming): it stays the step that held it back.
  retime: false,
  // A scheduled change made as time passes (music-session-picks.ts fire()):
  // part of the step that scheduled it, or of the start for a kept setting.
  fire: false,
  // The game's own command at the playhead (inject): not the listener's
  // doing; undo takes it back with their step before it.
  game: false,
};

// Before the log changes by `path` (STEPS): keeps the state to return to when
// that is an undo step. Any step but a slider drag going on ends the drag, so
// a drag after it is a step of its own.
export function step(s: MusicSession, path: string, { gesture = null, before }: { gesture?: number | null; before?: UndoState | null } = {}) {
  const rule = STEPS[path as keyof typeof STEPS];
  if (rule === undefined) throw Error("Not a change to the log: " + path);
  if (!rule) return;
  if (rule === "gesture") {
    if (gesture == null || gesture !== s.lastGesture) checkpoint(s, before);
    s.lastGesture = gesture;
    return;
  }
  checkpoint(s, before);
  s.lastGesture = null;
}

// The state kept for undo. The log is kept as a saved log without what the
// music depends on (derived again on loading, and the costly part to work
// out), serialised once: the key is that text but for the end of the log and
// the layer counts, which grow as it plays, with the changes scheduled.
export type UndoState = ReturnType<typeof state>;
function state(s: MusicSession) {
  if (!s.timeline) {
    const setup = { startEvent: s.startEvent, chosen: copySync(s.chosen) };
    return { setup, key: JSON.stringify(["setup", setup]) };
  }
  const changes = s.schedule.saved(),
    { head, layers, ...rest } = logData(s, s.timeline.log, { required: false }),
    body = JSON.stringify(rest),
    log = body.slice(0, -1) + ',"head":' + JSON.stringify(head) + ',"layers":' + JSON.stringify(layers) + "}";
  const route = structuredClone(s.route);
  return { log, route, key: body + JSON.stringify(changes) + (route ? JSON.stringify(route) : ""), at: s.timeline.time, changes, finished: !!s.finished };
}

// The state to keep before a change: the log as it stands, or null before
// there is one.
export const kept = (s: MusicSession) => (s.timeline ? state(s) : null);

// Keeps the state before a change (`before`, as kept() took it, when the
// change has been made since), which drops what could have been redone.
export function checkpoint(s: MusicSession, before = kept(s)) {
  if (!before) return;
  s.undos.push(before);
  if (s.undos.length > UNDOS) s.undos.shift();
  s.redos = [];
}

// Returns to the last state of `from` (undos or redos), keeping this one in
// `to`. Playing, it plays on from there, unless the music had finished there:
// then it stands finished, stopped, as it was. A state whose log no longer
// replays leaves both stacks as they were.
export function revert(s: MusicSession, from: UndoState[], to: UndoState[]) {
  endAudition(s);
  const now = state(s),
    // The same log and the same changes scheduled: that step changed nothing.
    idle = (x: UndoState) => x.key === now.key;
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
  s.route = structuredClone(x.route);
  s.schedule = new Schedule(x.changes);
  s.position(x.at);
  const f = x.finished && endingFinish(s);
  if (f) return void standFinished(s, f);
  if (!playing) return;
  s.phase = "playing";
  restart(s);
}

// Takes on a saved log, re-simulated, paused; the caller places the playhead.
// The log ends where its re-simulation does: at a Finish's exit cue, where
// this music data puts that before the saved end. A Library handoff's piece
// likewise comes up where the re-simulation has it, when that is no longer
// the saved time (a log saved under other music data, or by other engine
// rules): see handoffEntry. Only the handoff moves so; commands and picks keep
// their saved times (music-session-log.ts). `bounded` limits the replay
// (music-session-run.ts); a replay over its limit throws TOO_LONG, anything
// else that fails INVALID.
export function adopt(s: MusicSession, data: SavedLog, bounded: boolean | { steps: number } = false) {
  endAudition(s);
  const before = s.startEvent;
  s.startEvent = data.startEvent;
  s.setupRoots();
  let d, handoff;
  try {
    const layers = new Map<number, Layers>(data.layers.map(([i, total, audible]) => [i, { total, audible }]));
    const derive = (floor: number) => s.derive(data.commands, data.marks, data.head, { seed: data.seed, floor, layers, bounded });
    const saved = data.handoff,
      from = saved ? searchFrom(data.commands, saved) : 0;
    d = derive(from);
    const e = saved && handoffEntry(d.record.entries, saved, from);
    if (e && e !== d.record.entries[0]) d = derive(e.enteredAt);
    else if (!e && saved && from < saved.entered) d = derive(saved.entered);
    const first = e && d.record.entries[0];
    handoff = first && first.enteredAt !== saved.entered
      ? { at: d.record.voice(first.voice)?.start ?? first.enteredAt, entered: first.enteredAt, segment: first.segmentId }
      : saved;
  } catch (cause) {
    s.startEvent = before;
    s.setupRoots();
    if (cause instanceof Error && cause.message === TOO_LONG) throw cause;
    throw Error(INVALID, { cause });
  }
  supersede(s);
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
  s.record!.live = true;
  // A slider drag after this is not one of the log's, nor goes on one before it.
  s.lastGesture = null;
  s.gestures = data.commands.reduce((n, c) => Math.max(n, c.gesture ?? 0), s.gestures);
  s.base = s.clock();
  s.host.setBase(s.base);
}

// Where a handoff's piece is looked for: from the last start-up command (the
// start event, a start setting kept) logged at or before its saved entry. A
// start-up that ran unheard sets the start settings again once, and the piece
// is the first one entered from then on (music-session-start.ts): one entered
// during that start-up is not it. A log that does not name its piece looks
// from the saved time on, as before the piece was saved.
function searchFrom(commands: SavedLog["commands"], handoff: Handoff) {
  const { entered, segment } = handoff;
  if (segment == null) return entered;
  return commands.findLast((c) => c.at <= entered && (c.by === "start" || c.by === "keep"))?.at ?? 0;
}

// The entry that is a saved handoff's piece in a re-simulation recorded from
// `from` (searchFrom): the one entered at the saved time, if it is still that
// piece; else the first entry of the piece (`segment`) from `from` on, as the
// start found it (arrival: where the piece is entered, its audio starting at
// its pre-entry); else, where the log names no piece or the piece no longer
// comes up, the first entry from the saved time on. Null when there is none.
function handoffEntry(entries: SessionEntry[], saved: Handoff, from: number) {
  const its = (e: SessionEntry) => saved.segment == null || e.segmentId === saved.segment;
  return (
    entries.find((e) => e.enteredAt === saved.entered && its(e)) ??
    (saved.segment == null ? undefined : entries.find(e => e.segmentId === saved.segment && e.enteredAt >= from)) ??
    entries.find((e) => e.enteredAt >= saved.entered) ??
    null
  );
}
