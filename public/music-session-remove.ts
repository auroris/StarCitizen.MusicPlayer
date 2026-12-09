import type { HistoryLine, SessionEntry, SessionMark, LoggedCommand } from "../types/music-session.d.ts";
import type { Record as SessionRecord } from "./music-session-record.ts";
import type { EngineNote } from "./music-engine.ts";
import type { MusicEngine } from "./music-engine.ts";
import type { MusicSession } from "./music-session.ts";
// Taking one of the listener's own events back out of the log: a Game Input
// change (every command of a slider drag) or a pick, as its history line
// names it (music-session-record.ts). Functions of the session `s`.
//
// What goes is exactly what the event added. An input goes from the commands
// behind it, and only that input: a command that also set others keeps them,
// and one left setting nothing goes. A pick takes its command and its mark;
// a Continue or Finish, which log no command, their mark alone. Without a
// Finish the music goes on past the exit cue. Without the Continue that took
// the place of a Finish, that Finish stands again and ends the log, as
// picking it does: what was logged after its piece's exit cue goes, unless
// the Finish could not end the music there anyway (a move already planned).
// Everything else keeps its recorded time (music-session-log.ts). A later pick
// belongs to its entry: where the log without the event no longer has the
// same piece at that entry, or the piece no longer offers that way on, the log
// is cut at the first such pick, which goes with all that was logged after it.
// Later input changes always stay.
//
// A trial replay says beforehand whether the music changes: the removal is
// substantial when the pieces entered from the event on are not the same
// pieces at the same times, in the same number; where they are, when what the
// music goes on to after the log (the next piece the music system enters, and
// when) is not; whenever a later pick no longer fits; and when the log ends in
// a Finish with the event and not without it, or the other way round. A change to the mix
// alone (layer gains, filters) is not substantial. Trials are kept per line
// until the log changes, and leave the session as it was.
import { RATE, toSeconds as sec } from "./music-engine.ts";
import { CONTINUE, FINISH, INVALID } from "./music-session-record.ts";
import { leave } from "./music-session-playback.ts";
import { playFrom } from "./music-session-transport.ts";
import { finishOf, picked } from "./music-session-run.ts";
import { logKey, spans } from "./music-session-view.ts";
import { endAudition } from "./music-session-audition.ts";

// What removing a history line would do: { substantial, note, dropped, at,
// label, unchecked? }, or null when the line names nothing that can go. `note`
// is one sentence on the first difference; `dropped` counts the later picks
// that go; `at` is the event's time; `label` what the line says it did.
interface RemovalPlan {
  at: number;
  label: string;
  edit(command: LoggedCommand, index: number): LoggedCommand | null;
  mark(mark: SessionMark): boolean;
  finish?: number | null;
}
type Replay = ReturnType<typeof replay>;
export type RemovalCache = { log: string; found: Map<string, ReturnType<typeof attempt>> };

export function removal(s: MusicSession, line: HistoryLine) {
  return found(s, line)?.result ?? null;
}

// Removes a history line's event as one undo step, with the playhead put at
// its time: playing, the music plays on from there. { label, dropped }, or
// null when there is nothing to remove.
export function remove(s: MusicSession, line: HistoryLine) {
  if (!s.timeline || s.phase === "setup") return null;
  endAudition(s);
  const f = found(s, line);
  if (!f) return null;
  let r = f.replay;
  if (!r) {
    // A trial that could not finish within its limit is made in full.
    try {
      r = replay(s, f.plan, false);
    } catch (cause) {
      throw Error("This event cannot be removed: the log does not replay without it.", { cause });
    }
  }
  s.step("remove");
  const playing = s.phase === "playing";
  leave(s);
  Object.assign(s, { timeline: r.d.tl, record: r.d.record, marks: r.marks, head: r.d.tl.time, memo: {}, removals: null });
  s.record!.live = true;
  s.position(f.plan.at);
  if (!playing) Object.assign(s, { parked: null, moved: true });
  const at = s.at();
  playFrom(s, at.index, at.seconds);
  return { label: f.plan.label, dropped: r.dropped };
}

// Cancels a Game Input change held back (`id`, one of its inputs; all of
// them when not given), as one undo step.
export function cancelHeld(s: MusicSession, id?: number) {
  const h = s.queued;
  if (!h) return;
  endAudition(s);
  s.step("cancel");
  const ids = h.ids.filter((input: number) => String(input) !== String(id));
  if (id == null || !ids.length) {
    s.schedule.release("input");
    return s.settle();
  }
  const diff = structuredClone(h.diff);
  for (const key of ["groups", "parameters"] as const) if (diff[key]) delete diff[key][id];
  s.place(diff, ids, h.command.gesture);
}

// ── The trial ──────────────────────────────────────────────────────────
// A line's trial, worked out once per log: { plan, result, replay }.
function found(s: MusicSession, line: HistoryLine) {
  if (!s.timeline || s.phase === "setup" || !line) return null;
  const log = logKey(s) + "|" + s.head,
    key = JSON.stringify([line.kind, line.input, line.commands, line.gesture, line.entry, line.option, line.mark]);
  if (s.removals?.log !== log) s.removals = { log, found: new Map() };
  const kept = s.removals.found;
  if (!kept.has(key)) kept.set(key, attempt(s, line));
  return kept.get(key);
}

function attempt(s: MusicSession, line: HistoryLine) {
  const plan = planOf(s, line);
  if (!plan) return null;
  const base = { at: plan.at, label: plan.label, dropped: 0 };
  try {
    const r = replay(s, plan, true);
    return { plan, replay: r, result: { ...base, ...judge(s, plan, r), dropped: r.dropped } };
  } catch (e) {
    const why = e instanceof Error && e.message === INVALID ? "the log does not replay without it" : String(e instanceof Error ? e.message : e).replace(/\.$/, "").toLowerCase();
    return { plan, replay: null, result: { ...base, substantial: true, unchecked: true, note: "Whether the music changes could not be checked: " + why + "." } };
  }
}

// What a line's event is in the log: { at, label, edit(command, i) (the
// command as it stays, or null), mark(m) (true for a mark that goes),
// finish? (the exit cue of a Finish that stands again) }.
function planOf(s: MusicSession, line: HistoryLine): RemovalPlan | null {
  const log = s.timeline!.log;
  if (line.kind === "pick" && line.mark != null) {
    // A carried Continue has no line: this is one the listener picked.
    const m = s.marks.find((x: SessionMark) => !x.carried && x.at === line.mark && x.entry === line.entry && x.id === line.option);
    if (!m || (m.id !== CONTINUE && m.id !== FINISH)) return null;
    // A Continue that stands for its entry, picked in place of a Finish (the
    // mark before it, the pick it replaced: that order is the rule), brings
    // the Finish back.
    const e = s.entries[m.entry],
      mine = s.marks.filter((x: SessionMark) => x.entry === m.entry),
      v = e && s.record!.voice(e.voice),
      back = m.id === CONTINUE && mine.at(-1) === m && mine.at(-2)?.id === FINISH;
    return {
      at: m.at,
      label: line.text.replace(/^Chosen: /, ""),
      edit: (x) => x,
      mark: (x) => x === m,
      finish: back && v ? v.exitAt : null,
    };
  }
  if (line.kind === "pick") {
    const i = line.commands?.[0],
      c = i == null ? undefined : log[i];
    if (!c || c.by !== "pick" || c.entry !== line.entry || c.option !== line.option) return null;
    return {
      at: c.at,
      label: line.text.replace(/^Chosen: /, ""),
      edit: (x, j: number) => (j === i ? null : x),
      mark: (m) => m.at === c.at && m.entry === c.entry && m.id === c.option,
    };
  }
  const id = line.input;
  if (line.kind !== "input" || id == null) return null;
  const its = (c: LoggedCommand | undefined) => c?.by === "input" && (!c.input || c.input.some((input: number) => String(input) === String(id)));
  // Every command of a drag, though the line lists only those it showed.
  const mine = new Set<number>((line.commands ?? []).filter((i: number) => its(log[i])));
  if (line.gesture != null) log.forEach((c, i) => c.gesture === line.gesture && its(c) && mine.add(i));
  if (!mine.size) return null;
  const at = Math.min(...[...mine].map((i) => log[i].at)),
    gone = [...mine].filter((i) => !without(log[i], id)),
    goneAt = new Set(gone.map((i) => log[i].at));
  return {
    at,
    label: line.text.replace(/^You set · /, ""),
    edit: (x, j: number) => (mine.has(j) ? without(x, id) : x),
    // A change that took the place of a Finish picked for its piece logged a
    // Continue with it (carried): that goes too, with the command that
    // carried it. A log from before marks named that command says only when:
    // there, any input command then that goes takes it.
    mark: (m) => {
      if (m.id !== CONTINUE || m.carried !== true) return false;
      const by = carrier(m, log);
      return by != null ? gone.includes(by) : goneAt.has(m.at);
    },
  };
}

// The input command that carried Continue `m` (its place in `log`), or null
// where the mark does not name one that fits.
function carrier(m: SessionMark, log: LoggedCommand[]) {
  const c = m.command == null ? undefined : log[m.command];
  return Number.isSafeInteger(m.command) && c?.by === "input" && c.at === m.at ? m.command : null;
}

// A command without input `id`, or null when that leaves it setting nothing.
function without(c: LoggedCommand, id: number) {
  if (c.type !== "setGameSync") return null;
  const out = structuredClone(c);
  for (const key of ["groups", "parameters"] as const) if (out[key]) delete out[key][id];
  if (out.input) out.input = out.input.filter((input: number) => String(input) !== String(id));
  const left = Object.keys(out.groups ?? {}).length + Object.keys(out.parameters ?? {}).length;
  return left && (!out.input || out.input.length) ? out : null;
}

// The log without the event, re-simulated to the end of the log, or to the
// first later pick that no longer fits, cut there.
// { d (as derive gives it), commands, marks, end, dropped }.
function replay(s: MusicSession, plan: RemovalPlan, bounded: boolean) {
  // The commands left, and where each stands now: a carried Continue names
  // its command by its place in the log.
  const places = new Map<number, number>();
  let commands: LoggedCommand[] = [];
  s.timeline!.commands.forEach((c, j) => {
    const x = plan.edit(c, j);
    if (!x) return;
    places.set(j, commands.length);
    commands.push(x);
  });
  let marks = s.marks.filter((m: SessionMark) => !plan.mark(m)).map((m: SessionMark) => (m.command !== undefined && places.has(m.command) ? { ...m, command: places.get(m.command) } : m)),
    end = s.head,
    dropped = 0;
  const was = s.entries,
    layers = new Map(was.flatMap(e => e.layers && e.enteredAt < plan.at ? [[e.index, e.layers] as const] : [])),
    derive = (marks: SessionMark[]) => s.derive(commands, marks, end, { layers, bounded });
  // A Finish that stands again ends the log at its exit cue.
  const t = plan.finish;
  if (t != null && t < end) {
    const all: [typeof commands, typeof marks, number] = [commands, marks, end];
    [commands, marks, end] = [commands.filter((c) => c.at <= t), marks.filter((m: SessionMark) => m.at <= t), t];
    let d = null;
    try {
      d = derive(marks);
    } catch (e) {
      if (!(e instanceof Error && e.message === INVALID)) throw e;
    }
    if (d?.finish) return { d, commands, marks, end, dropped: all[1].length - marks.length, cut: all[0].length > commands.length || all[1].length > marks.length };
    [commands, marks, end] = all;
  }
  for (;;) {
    let d = null;
    try {
      d = derive(marks);
    } catch (e) {
      if (!(e instanceof Error && e.message === INVALID)) throw e;
    }
    // A pick its entry no longer offers fails the replay: look without picks.
    const entries = (d ?? derive([])).record.entries;
    const k = marks.findIndex((m: SessionMark) => m.at >= plan.at && !fits(entries[m.entry], was[m.entry], m.id));
    if (k < 0) {
      if (!d) throw Error(INVALID);
      return { d, commands, marks, end, dropped };
    }
    const m = marks[k],
      own = commands.findIndex((c) => c.by === "pick" && c.at === m.at && c.entry === m.entry && c.option === m.id);
    commands = commands.filter((c, i) => c.at < m.at || (c.at === m.at && (own < 0 || i < own)));
    dropped += marks.length - k;
    marks = marks.slice(0, k);
    end = m.at;
  }
}

// A pick still fits its entry: the same piece, offering that way on.
const fits = (e: SessionEntry | undefined, was: SessionEntry | undefined, id: string) =>
  !!e && !!was && e.segmentId === was.segmentId && (e.choices.has(id) || e.options.some((o) => o.id === id));

// ── Substantial or not ─────────────────────────────────────────────────
function judge(s: MusicSession, plan: RemovalPlan, r: Replay) {
  const ends = finishDiffers(s, r);
  if (ends) return { substantial: true, note: ends };
  const limit = r.dropped ? r.end : Infinity,
    later = (es: SessionEntry[]) => es.filter((e: SessionEntry) => e.enteredAt >= plan.at && e.enteredAt < limit);
  const note = entriesDiffer(s, later(s.entries), later(r.d.record.entries), r.d.record.entries);
  if (note) return { substantial: true, note };
  if (r.dropped)
    return { substantial: true, note: r.dropped > 1 ? "Later picks no longer fit the music they were made on." : "A later pick no longer fits the music it was made on." };
  const next = nextDiffers(s, r);
  return next ? { substantial: true, note: next } : { substantial: false, note: "The music stays the same." };
}

// The first difference between the pieces the log enters from the event on
// (`was`) and those the replay does (`now`; `all`, every entry of the replay).
function entriesDiffer(s: MusicSession, was: SessionEntry[], now: SessionEntry[], all: SessionEntry[]) {
  const at = (t: number) => time(s, t),
    playing = (es: SessionEntry[], t: number) => es.findLast((e: SessionEntry) => e.enteredAt < t)?.name ?? "silence";
  for (let i = 0; i < Math.max(was.length, now.length); i++) {
    const o = was[i],
      n = now[i];
    if (o && n && o.segmentId === n.segmentId && o.enteredAt === n.enteredAt) continue;
    if (!n) return "The music stays on " + playing(all, o.enteredAt) + " instead of moving to " + o.name + " at " + at(o.enteredAt) + ".";
    if (!o) return "The music moves to " + n.name + " at " + at(n.enteredAt) + " instead of staying on " + playing(s.entries, n.enteredAt) + ".";
    if (o.segmentId === n.segmentId) return n.name + " then enters at " + at(n.enteredAt) + " instead of " + at(o.enteredAt) + ".";
    return o.enteredAt === n.enteredAt
      ? "The music moves to " + n.name + " instead of " + o.name + " at " + at(n.enteredAt) + "."
      : "The music moves to " + n.name + " at " + at(n.enteredAt) + " instead of " + o.name + " at " + at(o.enteredAt) + ".";
  }
  return null;
}

// Whether the log ends in a Finish, as it stands and in the replay.
function finishDiffers(s: MusicSession, r: Replay) {
  const tl = s.timeline,
    head = { engine: tl!.time === s.head ? tl!.engine : tl!.stateAt(s.head), time: s.head },
    o = finishOf(s.runDeps, head, s.record!, picked),
    n = r.d.finish;
  if (!o && !n || o && n) return null;
  const at = (t: number) => time(s, t);
  if (n) {
    const name = r.d.record.entries[n.index]?.name ?? "this piece";
    return "The music ends with " + name + " at " + at(n.exitAt) + " instead of going on" + (r.cut ? ", and what was logged after that goes." : ".");
  }
  if (!o) return null;
  const name = s.entries[o.index]?.name ?? "this piece",
    next = ahead(s, r.d.tl.engine, r.d.record);
  return next
    ? "The music goes on to " + next.name + " at " + at(next.at) + " instead of ending with " + name + "."
    : "The music goes on past the exit cue of " + name + " instead of ending there.";
}

// Where the pieces agree: what the music goes on to after the log, as
// predicted at its end, from the log as it stands and from the replay.
function nextDiffers(s: MusicSession, r: Replay) {
  const tl = s.timeline,
    o = ahead(s, tl!.time === s.head ? tl!.engine : tl!.stateAt(s.head), s.record),
    n = ahead(s, r.d.tl.engine, r.d.record);
  if (o?.segment === n?.segment && o?.at === n?.at) return null;
  const at = (t: number) => time(s, t);
  if (!n && !o) return null;
  if (!n && o) return "Nothing then follows, instead of " + o.name + " at " + at(o.at) + ".";
  if (!n) return null;
  if (!o) return n.name + " then follows at " + at(n.at) + ", where nothing followed.";
  if (o.segment === n.segment) return n.name + " then follows at " + at(n.at) + " instead of " + at(o.at) + ".";
  return n.name + " then follows at " + at(n.at) + " instead of " + o.name + " at " + at(o.at) + ".";
}

// The next piece the music lane enters after the last entry of `record`, as
// a preview from `engine` has it: { segment, at, name }, or null.
function ahead(s: MusicSession, engine: MusicEngine, record: SessionRecord | null) {
  const e = record?.current();
  if (!e) return null;
  const v = record!.voice(e.voice),
    until = Math.max(engine.time, v?.endAt ?? engine.time) + 30 * RATE,
    entering = (n: EngineNote): n is Extract<EngineNote, { kind: "pieceEntered" }> => n.kind === "pieceEntered" && n.root === s.musicRoot && n.voiceKind === "segment" && n.voice !== e.voice;
  const n = engine.preview([], { until, stop: entering }).notes.find(entering);
  return n ? { segment: n.segment, at: n.at, name: s.trackName(n.target, n.segment) } : null;
}

// A simulation time as the whole log's seek bar shows it ("0:05.2").
function time(s: MusicSession, t: number) {
  const z = s.entries[0]?.origin ?? 0,
    tenths = Math.max(0, Math.round((sec(t - z) - (spans(s)[0]?.start ?? 0)) * 10));
  return Math.floor(tenths / 600) + ":" + String(Math.floor(tenths / 10) % 60).padStart(2, "0") + "." + (tenths % 10);
}
