import type { EngineCommand } from "./music-engine.ts";
import type { Handoff, LoggedCommand, SessionEntry, SessionMark, Layers } from "../types/music-session.d.ts";
import type { Catalog } from "./music-engine-catalog.ts";
import type { Schedule } from "./music-session-schedule.ts";
import type { Record as SessionRecord } from "./music-session-record.ts";

// The session's log engine: running, re-simulating, seeking and branching
// one log. The log is a timeline's commands (music-engine-timeline.ts) plus
// the listener's picks (marks); entries and history come from a record
// (music-session-record.ts) fed as the timeline steps, so re-simulating the
// same log rebuilds the same view.
//
// Functions of explicit dependencies `x` and a state slice `st`:
//   x  { catalog, interval?, musicRoot, makeRecord(options), now? (ms) }
//   st { timeline, record, marks, head (the end of the log), seed,
//        handoff ({ at, entered, segment? } or null), floor }
// The session passes itself as `st`, so the fields stay where its other
// parts read them.
//
// A Finish ends the log: the simulation does not pass the exit cue of the
// piece playing while Finish is the pick for its entry (finishOf), whether
// the log is played, sought past its end or re-simulated.
import { RATE } from "./music-engine.ts";
import { MusicTimeline } from "./music-engine-timeline.ts";
import { FINISH } from "./music-session-record.ts";

interface RunContext {
  catalog: Catalog; interval?: number; musicRoot: number | null;
  makeRecord: (options: { floor?: number; layers?: Map<number, Layers> }) => SessionRecord;
  now?: () => number;
}
interface RunState {
  timeline: MusicTimeline | null; record: SessionRecord | null; marks: SessionMark[]; head: number; seed: number;
  handoff: Handoff | null; floor: number;
}
type PickOf = (entry: SessionEntry) => string | null | undefined;
export interface Finish { index: number; voice: string; exitAt: number; endAt: number }

export const INTERVAL = 10 * RATE, // timeline snapshot spacing
  REPLAY_MS = 2000, // a bounded run's time limit
  REPLAY_STEPS = 100000, // and its step limit
  LOAD_STEPS = 10000000, // a loaded log's step limit: against a log the engine never gets through, not a long one
  TOO_LONG = "Music log exceeds the replay limit.";
// A bounded run: a trial (true: REPLAY_MS and REPLAY_STEPS), or { ms?, steps? }.
const limits = (bounded: boolean | {steps?: number; ms?: number}) => (bounded === true ? { ms: REPLAY_MS, steps: REPLAY_STEPS } : bounded || null);

const clock = () => performance.now();

export function newTimeline(x: RunContext, seed?: number, commands: LoggedCommand[] = []) {
  return new MusicTimeline({ catalog: x.catalog, seed, commands, interval: x.interval ?? INTERVAL });
}
// Where a log's record starts: a Library handoff's piece is entered there.
export const recordFloor = (st: RunState) => st.handoff?.entered ?? 0;
export function newRecord(x: RunContext, st: RunState, options: { floor?: number; layers?: Map<number, Layers> } = {}) {
  return x.makeRecord({ floor: recordFloor(st), ...options });
}

// The Finish standing where the timeline is: the piece playing on the music
// lane, when Finish is the pick for its entry (`pickOf(entry)`), its exit cue
// is still to come and no move elsewhere is pending.
// { index, voice, exitAt, endAt, voices (the engine's) }, or null.
export function finishOf(x: Pick<RunContext, "musicRoot">, tl: Pick<MusicTimeline, "time" | "engine">, record: SessionRecord, pickOf: PickOf) {
  const e = record.current();
  if (!e || pickOf(e) !== FINISH || !e.options.some(o => o.id === FINISH)) return null;
  const lane = tl.engine.lanes().find(l => l.root === x.musicRoot);
  if (!lane || lane.cur !== e.voice || lane.pending) return null;
  const voices = tl.engine.voices(),
    v = voices.find(y => y.id === e.voice);
  if (v?.kind !== "segment" || tl.time > v.exitAt) return null;
  return { index: e.index, voice: v.id, exitAt: v.exitAt, endAt: v.endAt, voices };
}
// The pick the log holds for an entry (no change held back), or null.
export const picked = (e: SessionEntry) => (e.picked ? e.pick : null);

// Re-simulates a log from its start, to `upTo` or to the Finish that ends it
// (`finish`, as finishOf gives it: the timeline then stands at its exit cue,
// which a log saved under other music data may put before `upTo`). A log with
// anything logged after that cue went on past it, and is run as it is.
export function derive(x: RunContext, commands: LoggedCommand[], marks: SessionMark[], upTo: number, { seed, floor, layers, bounded = false }: { seed?: number; floor?: number; layers?: Map<number, Layers>; bounded?: boolean | { steps: number } } = {}) {
  const tl = newTimeline(x, seed, commands);
  const record = x.makeRecord({ floor, layers });
  marks = marks.filter(m => m.at <= upTo);
  // The marks are made once the run is over; until then the picks they leave.
  const picks = new Map(marks.map(m => [m.entry, m.id])),
    last = Math.max(commands.findLast(c => c.at <= upTo)?.at ?? 0, marks.at(-1)?.at ?? 0);
  const ending = (pickOf: PickOf) => {
    const f = finishOf(x, tl, record, pickOf);
    return f && f.exitAt >= last ? f : null;
  };
  const finishes = marks.some(m => m.id === FINISH);
  runTo(x, tl, record, upTo, bounded, finishes ? () => ending(e => picks.get(e.index)) : null);
  for (const m of marks) record.mark(m);
  const finish = finishes ? ending(picked) : null;
  return { tl, record, finish: finish && { index: finish.index, voice: finish.voice, exitAt: finish.exitAt, endAt: finish.endAt } };
}
// Steps a timeline to `to`, feeding the record: logged commands at or
// before it, events before it. Bounded (see limits), a run that takes too
// long throws TOO_LONG.
// Where `ending()` gives a Finish standing, the run ends at its exit cue.
export function runTo(x: RunContext, tl: MusicTimeline, record: SessionRecord, to: number, bounded: boolean | { steps: number } = false, ending: (() => { exitAt: number } | null) | null = null) {
  let steps = 0,
    end = to;
  const now = x.now ?? clock,
    limit = limits(bounded),
    most = limit?.steps ?? Infinity;
  const deadline = limit?.ms != null ? now() + limit.ms : Infinity;
  const music = x.musicRoot;
  for (;;) {
    const finish = ending?.();
    end = finish ? Math.min(to, finish.exitAt) : to;
    const t = tl.next();
    if (t == null) break;
    const command = tl.log[tl.applied]?.at === t;
    if (command ? t > end : t >= end) break;
    if (limit && (++steps > most || (deadline < Infinity && now() > deadline))) throw Error(TOO_LONG);
    const r = tl.step()!;
    record.feed(r, tl.engine);
    if (r.notes.some(n => n.kind === "pieceEntered" && n.root === music)) tl.mark();
  }
  if (end > tl.time) tl.advance(end);
}
// Playback: behind the end of the log the timeline replays; at the end it
// runs on and the record grows, up to a Finish's exit cue.
export function advanceTo(x: RunContext, st: RunState, target: number) {
  const tl = st.timeline!;
  if (target <= tl.time) return;
  if (tl.time < st.head || tl.applied < tl.length) {
    tl.advance(Math.min(target, st.head));
    tl.engine.take();
    if (target <= st.head) return;
  }
  st.record!.live = true;
  runTo(x, tl, st.record!, target, false, () => finishOf(x, tl, st.record!, picked));
  st.head = Math.max(st.head, tl.time);
}
// Seeking (no branch). Past the end of the log it simulates on, as far as
// advanceTo goes. Scheduled changes (`schedule`) before T are dropped.
export function position(x: RunContext, st: RunState, T: number, schedule: Schedule) {
  const tl = st.timeline!;
  T = Math.max(T, st.floor);
  if (schedule) schedule.changes = schedule.changes.filter(c => c.at >= T);
  if (T <= st.head) tl.seek(T);
  else {
    tl.seek(st.head);
    advanceTo(x, st, T);
  }
}
// Makes T the end of the log: what was logged after it goes.
export function branch(x: RunContext, st: RunState, T: number) {
  const tl = st.timeline!;
  st.marks = st.marks.filter(m => m.at <= T);
  if (T === st.head && tl.time === T && tl.applied === tl.length) return;
  const entries = st.record?.entries ?? [];
  const layers = new Map<number, Layers>(entries.filter(e => e.layers && e.enteredAt < T).map(e => [e.index, e.layers!]));
  const d = derive(x, tl.commands.filter(c => c.at <= T), st.marks, T, { seed: st.seed, floor: recordFloor(st), layers });
  st.timeline = d.tl;
  st.record = d.record;
  st.record!.live = true;
  st.head = d.tl.time;
}
// A command at the playhead, which must be the end of the log.
export function apply(st: RunState, command: EngineCommand) {
  const tl = st.timeline!,
    notes = tl.command(command);
  st.record!.feed({ at: tl.time, command: tl.log.at(-1), index: tl.length - 1, notes }, tl.engine);
}
// A pick at the playhead. The record checks it first (and throws, changing
// nothing, for one its entry does not offer): a mark in the log that does not
// fit would fail every later re-simulation, save and undo of it.
export function mark(st: RunState, m: Omit<SessionMark, "at">) {
  const full = { at: st.timeline!.time, ...m };
  st.record!.mark(full);
  st.marks.push(full);
}
// At the end of the log, what falls due now happens now.
export function catchUp(x: RunContext, st: RunState) {
  const tl = st.timeline!;
  if (tl.time === st.head && tl.next() === tl.time) advanceTo(x, st, tl.time + 1);
}
// In a piece's lead-in a change at the playhead comes before the piece has
// entered, so the log, cut off there, no longer holds it (`lead`, entry
// `index` before the change): the log is run on to its entry and the
// playhead put back, unless a change in `schedule` falls due on the way.
export function keepEntry(x: RunContext, st: RunState, lead: SessionEntry | undefined, index: number, schedule: Schedule) {
  if (!lead || st.record?.entries?.[index]) return;
  const due = schedule.next(st.record!.current());
  if (due && due.at <= lead.enteredAt) return;
  const T = st.timeline!.time;
  advanceTo(x, st, lead.enteredAt + 1);
  position(x, st, T, schedule);
}
