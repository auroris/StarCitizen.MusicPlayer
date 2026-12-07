// Undo and redo. Whatever changes the log's course (a pick, a game input, a
// reset, a loaded log) can be taken back: the log as it stood is kept as a
// saved log (music-session-log.js) with where the playhead was and the
// changes then scheduled, and undo returns to all three. Functions of the
// session `s`, whose `undos` and `redos` hold the states.
import { INVALID } from "./music-session-record.js";
import { readLog, writeLog } from "./music-session-log.js";
import { Schedule } from "./music-session-schedule.js";
import { copySync } from "./music-session-sync.js";
import { restart } from "./music-session-playback.js";
import { endAudition } from "./music-session-audition.js";

const UNDOS = 100; // changes that can be taken back

function state(s) {
  const changes = s.schedule.saved();
  return { log: writeLog(s), key: JSON.stringify([s.timeline.log, s.marks, changes]), at: s.timeline.time, changes };
}

// Keeps the state before a change, which drops what could have been redone.
export function checkpoint(s) {
  if (!s.timeline) return;
  s.undos.push(state(s));
  if (s.undos.length > UNDOS) s.undos.shift();
  s.redos = [];
}

// Returns to the last state of `from` (undos or redos), keeping this one in
// `to`. Playing, it plays on from there.
export function revert(s, from, to) {
  endAudition(s);
  const now = s.timeline ? state(s) : null,
    // The same log and the same changes scheduled: that step changed nothing.
    idle = (x) => now && x.key === now.key;
  let x = from.pop();
  while (x && idle(x)) x = from.pop();
  if (!x) return;
  if (now) to.push(now);
  const playing = s.phase === "playing";
  adopt(s, readLog(x.log, s));
  s.schedule = new Schedule(x.changes);
  s.position(x.at);
  if (!playing) return;
  s.phase = "playing";
  s.moved = false;
  restart(s);
}

// Takes on a saved log, re-simulated, paused; the caller places the playhead.
// The log ends where its re-simulation does: at a Finish's exit cue, where
// this music data puts that before the saved end. A Library handoff's piece
// likewise comes up where the re-simulation has it: the first piece entered
// from the saved time on, when that is no longer the saved time itself (a
// log saved under other music data, or by an earlier version).
export function adopt(s, data, bounded = false) {
  endAudition(s);
  const before = s.startEvent;
  s.startEvent = data.startEvent;
  s.setupRoots();
  let d;
  try {
    const layers = new Map(data.layers.map(([i, total, audible]) => [i, { total, audible }]));
    d = s.derive(data.commands, data.marks, data.head, { seed: data.seed, floor: data.handoff?.entered ?? 0, layers, bounded });
  } catch (cause) {
    s.startEvent = before;
    s.setupRoots();
    throw Error(INVALID, { cause });
  }
  const first = d.record.entries[0],
    moved = data.handoff && first && first.enteredAt !== data.handoff.entered,
    handoff = moved ? { at: d.record.voice(first.voice)?.start ?? first.enteredAt, entered: first.enteredAt } : data.handoff;
  s.transportGen++;
  s.transitioning = false;
  s.host.halt();
  s.clear();
  Object.assign(s, {
    seed: data.seed,
    handoff,
    recorded: data.gameVersion ?? null,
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
  s.base = s.clock();
  s.host.setBase(s.base);
}
