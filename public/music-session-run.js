// The session's log engine: running, re-simulating, seeking and branching
// one log. The log is a timeline's commands (music-engine-timeline.js) plus
// the listener's picks (marks); entries and history come from a record
// (music-session-record.js) fed as the timeline steps, so re-simulating the
// same log rebuilds the same view.
//
// Functions of explicit dependencies `x` and a state slice `st`:
//   x  { catalog, interval?, musicRoot, makeRecord(options), now? (ms) }
//   st { timeline, record, marks, head (the end of the log), seed,
//        handoff ({ at, entered } or null), floor }
// The session passes itself as `st`, so the fields stay where its other
// parts read them.
import { RATE } from "./music-engine.js";
import { MusicTimeline } from "./music-engine-timeline.js";

export const INTERVAL = 10 * RATE, // timeline snapshot spacing
  REPLAY_MS = 2000, // a bounded run's time limit
  REPLAY_STEPS = 100000; // and its step limit

const clock = () => performance.now();

export function newTimeline(x, seed, commands = []) {
  return new MusicTimeline({ catalog: x.catalog, seed, commands, interval: x.interval ?? INTERVAL });
}
// Where a log's record starts: a Library handoff's piece is entered there.
export const recordFloor = (st) => st.handoff?.entered ?? 0;
export function newRecord(x, st, options = {}) {
  return x.makeRecord({ floor: recordFloor(st), ...options });
}

// Re-simulates a log from its start.
export function derive(x, commands, marks, upTo, { seed, floor, layers, bounded = false } = {}) {
  const tl = newTimeline(x, seed, commands);
  const record = x.makeRecord({ floor, layers });
  runTo(x, tl, record, upTo, bounded);
  for (const m of marks) if (m.at <= upTo) record.mark(m);
  return { tl, record };
}
// Steps a timeline to `to`, feeding the record: logged commands at or
// before it, events before it. Bounded, a run that takes too long throws.
export function runTo(x, tl, record, to, bounded = false) {
  let steps = 0;
  const now = x.now ?? clock;
  const deadline = bounded ? now() + REPLAY_MS : Infinity;
  const music = x.musicRoot;
  for (;;) {
    const t = tl.next();
    if (t == null) break;
    const command = tl.log[tl.applied]?.at === t;
    if (command ? t > to : t >= to) break;
    if (bounded && (++steps > REPLAY_STEPS || now() > deadline)) throw Error("Music log exceeds the replay limit.");
    const r = tl.step();
    record.feed(r, tl.engine);
    if (r.notes.some((n) => n.kind === "pieceEntered" && n.root === music)) tl.mark();
  }
  if (to > tl.time) tl.advance(to);
}
// Playback: behind the end of the log the timeline replays; at the end it
// runs on and the record grows.
export function advanceTo(x, st, target) {
  const tl = st.timeline;
  if (target <= tl.time) return;
  if (tl.time < st.head || tl.applied < tl.length) {
    tl.advance(Math.min(target, st.head));
    tl.engine.take();
    if (target <= st.head) return;
  }
  st.record.live = true;
  runTo(x, tl, st.record, target);
  st.head = Math.max(st.head, tl.time);
}
// Seeking (no branch). Past the end of the log it simulates on. Scheduled
// changes (`schedule`) before T are dropped.
export function position(x, st, T, schedule) {
  const tl = st.timeline;
  T = Math.max(T, st.floor);
  if (schedule) schedule.changes = schedule.changes.filter((c) => c.at >= T);
  if (T <= st.head) tl.seek(T);
  else {
    tl.seek(st.head);
    advanceTo(x, st, T);
  }
}
// Makes T the end of the log: what was logged after it goes.
export function branch(x, st, T) {
  const tl = st.timeline;
  st.marks = st.marks.filter((m) => m.at <= T);
  if (T === st.head && tl.time === T && tl.applied === tl.length) return;
  const entries = st.record?.entries ?? [];
  const layers = new Map(entries.filter((e) => e.layers && e.enteredAt < T).map((e) => [e.index, e.layers]));
  const d = derive(x, tl.commands.filter((c) => c.at <= T), st.marks, T, { seed: st.seed, floor: recordFloor(st), layers });
  st.timeline = d.tl;
  st.record = d.record;
  st.record.live = true;
  st.head = T;
}
// A command at the playhead, which must be the end of the log.
export function apply(st, command) {
  const tl = st.timeline,
    notes = tl.command(command);
  st.record.feed({ at: tl.time, command: tl.log.at(-1), notes }, tl.engine);
}
export function mark(st, m) {
  const full = { at: st.timeline.time, ...m };
  st.marks.push(full);
  st.record.mark(full);
}
// At the end of the log, what falls due now happens now.
export function catchUp(x, st) {
  const tl = st.timeline;
  if (tl.time === st.head && tl.next() === tl.time) advanceTo(x, st, tl.time + 1);
}
// In a piece's lead-in a change at the playhead comes before the piece has
// entered, so the log, cut off there, no longer holds it (`lead`, entry
// `index` before the change): the log is run on to its entry and the
// playhead put back, unless a change in `schedule` falls due on the way.
export function keepEntry(x, st, lead, index, schedule) {
  if (!lead || st.record?.entries?.[index]) return;
  const due = schedule.next(st.record.current());
  if (due && due.at <= lead.enteredAt) return;
  const T = st.timeline.time;
  advanceTo(x, st, lead.enteredAt + 1);
  position(x, st, T, schedule);
}
