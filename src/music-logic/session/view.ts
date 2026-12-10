// What the Music Logic view shows of a session: the snapshot live-view.ts
// renders, the log as one stretch of time for the seek bar, each entry's
// voice records, the game levels on offer and the predictions (what plays
// next, where a change lands). Read-only functions of the session `s`;
// predictions are cached in s.memo.
import type { HistoryLine, RecordedVoice, SessionEntry } from "../../../types/music-session.d.ts";
import type { GameSync } from "../../audio/wwise.ts";
import type { MusicSession } from "./session.ts";
import type { LiveMoving, LiveSnapshot, LiveStructure } from "../../../types/live.d.ts";
import type { EngineNote } from "../engine/engine.ts";
import { RATE, toSeconds as sec } from "../engine/engine.ts";
import { SEGMENT, createPlaylist, resolve } from "../model.ts";
import { conditions, groupName, silenceAt, silenceNote, valueName } from "../advisor.ts";
import { groupValue, parameterValue, syncAt, syncControls } from "../../audio/wwise.ts";
import { spaced } from "../../catalog/value-names.ts";
import { FINISH } from "./record.ts";
import { fadeStart } from "./voices.ts";
import { lastPlan, pickCommand, planOf } from "./schedule.ts";
import { starting } from "./state.ts";

const SHOWN = 3 * RATE; // how long the mark of a change just made stays
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

function playbackHistory(e: SessionEntry, rec: RecordedVoice | null, t: number, fade: number | null) {
  const actions: HistoryLine[] = [];
  const add = (time: number | null, text: string) => {
    if (time != null && time <= t) actions.push({ at: clamp(sec(time - e.origin), 0, e.duration), text, kind: "playback" });
  };
  const last = rec?.points.at(-1);
  if (rec && last && fade != null && fade < rec.stopAt) {
    const seconds = Number(sec(last[0] - fade).toFixed(3));
    add(Math.max(fade, rec.start), "Fade out over " + seconds + " s");
  }
  const cut = rec && last?.[2] && last[1] === 0 && last[0] === rec.stopAt && rec.stopAt < rec.endAt;
  add(e.stoppedAt ?? (cut ? rec.stopAt : null), "Stop playback");
  return actions.length ? [...e.history, ...actions].sort((a, b) => a.at - b.at) : e.history;
}

// Game Input changes held back, as lines on the entry playing where they will
// be heard: { at, text, kind: "waiting", input }, one per input.
function waitingHistory(s: MusicSession, e: SessionEntry) {
  const h = s.queued;
  if (!h || s.trial) return [];
  const at = clamp(sec(h.heard - e.origin), 0, e.duration),
    after = s.effective(),
    settings = s.settings;
  const shown = (id: number) =>
    Object.hasOwn(h.diff.groups ?? {}, id)
      ? valueName(groupValue(id, after, settings), id, settings)
      : String(Number(parameterValue(id, after, settings).toFixed(2)));
  return h.ids.map((id: number) => ({ at, text: "Waiting · " + groupName(id, settings) + " → " + shown(id), kind: "waiting", input: id }));
}

// Changes whenever the log does (not as it only grows while playing): a new
// timeline, a command or a pick more or less.
const serials = new WeakMap();
let serial = 0;
export function logKey(s: MusicSession) {
  const tl = s.timeline;
  if (!tl) return "";
  if (!serials.has(tl)) serials.set(tl, ++serial);
  return serials.get(tl) + ":" + tl.length + ":" + s.marks.length;
}

// Where entry `i` (`e`) has got to, in seconds into it: the current one at
// the playhead, a past one where it stopped (or where its voice is while it
// still sounds out).
function entryPosition(s: MusicSession, e: SessionEntry, i: number, at: ReturnType<MusicSession["at"]>, t: number) {
  const rec = s.record!.voice(e.voice);
  let position = 0;
  if (i === at.index) position = at.seconds;
  else if (i < at.index)
    position = e.playedOut || !rec ? (e.playedOut ? e.duration : (e.endPos ?? e.duration)) : sec(Math.min(t, rec.stopAt) - rec.origin);
  return clamp(position, 0, e.duration);
}

// The game state as heard at the playhead (an audition's, while one plays).
function heardSync(s: MusicSession, t: number, sync: GameSync) {
  const auditionSync = s.trial && (s.trial.told ? s.trial.after : s.trial.before);
  if (auditionSync) return syncAt(auditionSync, s.p - s.trial!.epoch.offset);
  const heard = s.timeline && s.record!.syncChanges.findLast((change) => change.at <= t);
  return syncAt(heard?.sync ?? (s.timeline ? s.setupState : sync), t);
}

// What the view shows that changes only when something happens (an action,
// an entry beginning or ending, a held change landing, a line joining a
// history): everything but the positions and the levels as heard, which
// moving() gives. Equal (as JSON) from one pump pass to the next while
// nothing happens.
export function structure(s: MusicSession): LiveStructure {
  const at = s.at(),
    t = s.timeline ? s.displayTime() : 0,
    playing = s.phase === "playing",
    done = s.finished,
    list = spans(s),
    from = list[0]?.start ?? 0;
  const entries = s.entries.map((e, i) => {
    const state = i < at.index ? "past" : i === at.index ? "current" : "ahead";
    const rec = s.record!.voice(e.voice),
      selected = s.selectedOf(e),
      held = s.schedule.pickFor(i) != null;
    const natural = e.playedOut || s.finishing?.index === i || done?.index === i;
    let fade = !natural && rec ? fadeStart(rec.points) : null;
    if (rec && fade != null && fade === rec.start && rec.fadeOutAt != null) fade = Math.min(fade, rec.fadeOutAt);
    const history = natural ? e.history : playbackHistory(e, rec, t, fade),
      waits = state === "current" ? waitingHistory(s, e) : [];
    return {
      id: e.id,
      name: e.name,
      path: e.path,
      duration: e.duration,
      // Where its piece's origin falls on the whole log's bar, in seconds.
      offset: list[i].zero - from,
      entry: e.entry,
      exit: e.exit,
      state,
      fading: rec != null && fade != null && t >= fade && t < rec.stopAt,
      history: waits.length ? [...history, ...waits].sort((a, b) => a.at - b.at) : history,
      layers: state === "current" && playing ? (s.layersOf(e.voice) ?? { total: 0, audible: 0 }) : (e.layers ?? { total: 0, audible: 0 }),
      options: e.options.map((o) => ({ ...o })),
      selected,
      isDefault: !e.picked && selected != null && !held,
      locked: false,
      waiting: held,
      inLibrary: !!s.inLibrary(e.segmentId),
      points: (e.points ??= s.record!.points(e)),
      landings: landings(s, e, state === "current"),
    };
  });
  const current = s.entries[at.index];
  // A change held back shows as made, marked as waiting.
  const auditionSync = s.trial && (s.trial.told ? s.trial.after : s.trial.before);
  const sync = auditionSync ?? s.effective(),
    waiting = s.schedule.waiting();
  const roots = playing ? s.timeline!.engine.lanes().map((l) => l.root) : s.roots;
  const activeConditions = conditions(roots, s.nodes, sync, s.settings);
  const { duration, marks } = overview(s, list);
  return {
    phase: s.phase,
    starting: starting(s),
    startEvents: s.starts.map((e) => ({ id: e.id, name: spaced(e.name) })),
    startEvent: s.startEvent,
    inputTiming: s.inputWhen,
    warning: warning(s, sync),
    audition: s.trial ? { index: s.trial.index, id: s.trial.id } : null,
    canUndo: s.undos.length > 0,
    canRedo: s.redos.length > 0,
    logKey: logKey(s),
    conditions: activeConditions.filter((c) => !s.settings.switchGroups?.[c.id]?.points?.length).map((c) => ({ ...c, waiting: waiting.has(c.id) })),
    parameters: parameterList(s, activeConditions, sync).map((p) => ({ ...p, waiting: waiting.has(p.id) })),
    entries,
    nextTrackName: nextTrackName(s, current),
    current: current ? { index: at.index, name: current.name, duration: current.duration } : null,
    timeline: { duration, marks },
    canDownload: s.entries.length > 0 && !s.busy,
    busy: s.busy,
  };
}

// What the view shows that moves because the clock runs: each entry's
// position (by id), the current one's, the whole log's, and each game
// parameter's level as heard (by id; `parameters` are the ids shown, from
// structure()). Cheap enough for every frame.
export function moving(s: MusicSession, parameters: readonly number[]): LiveMoving {
  const at = s.at(),
    t = s.timeline ? s.displayTime() : 0,
    list = spans(s),
    current = s.entries[at.index];
  const sync = (s.trial && (s.trial.told ? s.trial.after : s.trial.before)) ?? s.effective(),
    heard = heardSync(s, t, sync);
  return {
    entries: Object.fromEntries(s.entries.map((e, i) => [e.id, entryPosition(s, e, i, at, t)])),
    current: current ? at.seconds : null,
    timeline: overview(s, list).position,
    parameters: Object.fromEntries(parameters.map((id) => [id, parameterValue(id, heard, s.settings)])),
  };
}

// The two merged: what the logs, the tests and window.scMusic read.
export function snapshot(s: MusicSession): LiveSnapshot {
  const shape = structure(s), now = moving(s, shape.parameters.map((p) => p.id));
  return {
    ...shape,
    entries: shape.entries.map((e) => ({ ...e, position: now.entries[e.id] })),
    current: shape.current && { ...shape.current, position: now.current ?? 0 },
    timeline: { ...shape.timeline, position: now.timeline },
    parameters: shape.parameters.map((p) => ({ ...p, actual: now.parameters[p.id] })),
  };
}

// The log as one stretch of time: where each entry takes over from the one
// before, and where the last one ends. `zero` is each piece's origin.
export function spans(s: MusicSession) {
  const es = s.entries;
  if (!es.length) return [];
  const z = es[0].origin;
  const out: {zero: number; start: number; end?: number}[] = es.map((e, i) => ({
    zero: sec(e.origin - z),
    start: i ? sec(e.enteredAt - z) : sec(Math.max(s.floor, s.record!.voice(e.voice)?.start ?? e.origin) - z),
  }));
  for (let i = 1; i < out.length; i++) out[i].start = Math.max(out[i].start, out[i - 1].start);
  const last = es[es.length - 1];
  out[out.length - 1].end = out[out.length - 1].zero + (last.endPos ?? (s.selectedOf(last) === FINISH || last.exit <= 0 ? last.duration : last.exit));
  return out;
}

// The seek bar over the whole log: { position, duration, marks } in seconds.
function overview(s: MusicSession, list = spans(s)) {
  if (!list.length) return { position: 0, duration: 0, marks: [] };
  const from = list[0].start,
    at = s.at(),
    here = list[clamp(at.index, 0, list.length - 1)];
  const duration = Math.max(0, list[list.length - 1].end! - from);
  return {
    position: clamp(here.zero + at.seconds - from, 0, duration),
    duration,
    marks: list.slice(1).map((x) => x.start - from),
  };
}

// Each entry's voices on the log's timeline, in seconds from the first
// entry's origin.
export function records(entries: SessionEntry[]) {
  if (!entries.length) return [];
  const z = entries[0].origin;
  return entries.map((e, index) => ({
    index,
    at: sec(e.origin - z),
    items: [...e.records.values()].map((v) => ({
      segmentId: v.segment,
      kind: v.kind,
      takes: v.takes,
      sync: v.sync,
      rel: sec(v.origin - e.origin),
      offset: sec(v.offset),
      stop: sec(v.stopAt - v.origin),
      origin: sec(v.origin - z),
      start: sec(v.start - z),
      end: sec(v.stopAt - z),
      points: v.points.map(([t, g, j]) => [sec(t - z), g, j]),
    })),
  }));
}

// The piece the Game Inputs are about: the one at the playhead, or before
// the start the first one the set-up leads to.
function shownSegment(s: MusicSession, sync: GameSync = s.sync) {
  const e = s.entries[s.at().index];
  if (e) return s.segments.get(e.segmentId) ?? null;
  if (s.musicRoot == null) return null;
  const target = resolve(s.musicRoot, s.nodes, sync, s.settings).target,
    first = target == null ? null : (s.nodes[target]?.type === SEGMENT ? target : createPlaylist(target, s.nodes, () => 0).next());
  return first == null ? null : s.segments.get(first) ?? null;
}

// What the Library says of a cue the game's values silence, for that piece.
function warning(s: MusicSession, sync: GameSync) {
  const segment = shownSegment(s, sync);
  if (!segment) return "";
  const key = segment.id + JSON.stringify(sync);
  if (s.memo.warning?.key !== key) s.memo.warning = { key, text: silenceNote(silenceAt(segment, s.nodes, sync, s.settings), "piece") };
  return s.memo.warning.text;
}

// The game levels (parameters) the piece shown responds to, with the ranges
// of the switches they drive.
function parameterList(s: MusicSession, activeConditions: ReturnType<typeof conditions>, sync: GameSync) {
  const segs = [],
    shown = shownSegment(s);
  if (shown) segs.push(shown);
  const drivers = activeConditions.flatMap(c => { const d = s.settings.switchGroups?.[c.id]; return d?.points.length ? [d] : []; });
  const key = JSON.stringify([segs.map((x) => x.id), activeConditions.map(c => c.id)]);
  if (s.memo.parameters?.key !== key) {
    const found = new Map<number, {id: number; initial: number; min: number; max: number}>();
    for (const seg of segs)
      for (const p of syncControls(seg, s.nodes, s.settings).parameters) {
        const had = found.get(p.id);
        found.set(p.id, had ? { ...had, min: Math.min(had.min, p.min), max: Math.max(had.max, p.max) } : p);
      }
    for (const { parameter: id, points } of drivers) {
      const initial = parameterValue(id, null, s.settings);
      const p = found.get(id) ?? { id, initial, min: initial, max: initial };
      for (const [threshold] of points) {
        p.min = Math.min(p.min, threshold);
        p.max = Math.max(p.max, threshold);
      }
      found.set(id, p);
    }
    s.memo.parameters = { key, list: [...found.values()] };
  }
  return s.memo.parameters.list.map((p) => ({
    id: p.id,
    name: s.settings?.names?.[p.id] ? groupName(p.id, s.settings) : "Game level",
    min: p.min,
    max: p.max,
    value: parameterValue(p.id, sync, s.settings),
    initial: p.initial,
  }));
}

// The name of what plays after entry `e`, from the log where it goes on,
// else from a preview with the scheduled changes made. Paused or stopped, a
// pick still shows where the music would go.
function nextTrackName(s: MusicSession, e?: SessionEntry) {
  if (!e || !s.timeline || s.finishing || s.finished) return null;
  const sel = s.selectedOf(e);
  if (sel === FINISH && s.hasFinish(e)) return null;
  const next = s.entries[e.index + 1];
  if (next) return next.name;
  return comingUp(s, e).name;
}

// What the music goes on to after entry `e`, the last of the log, with the
// scheduled changes made: { key, name, voices }, the next track's name (null
// when nothing follows within reach) and the voices that start on the way to
// it, as a preview up to its entry has them. Worked out once per `key`.
export function comingUp(s: MusicSession, e: SessionEntry) {
  const tl = s.timeline,
    key = JSON.stringify([e.id, e.voice, s.musicLane()?.pending, tl!.applied, tl!.length, s.marks.length, s.schedule.preview()]);
  if (s.memo.next?.key !== key) {
    const v = s.record!.voice(e.voice),
      until = Math.max(tl!.time, v?.endAt ?? tl!.time) + 30 * RATE,
      entering = (n: EngineNote): n is Extract<typeof n, {kind: "pieceEntered"}> => n.kind === "pieceEntered" && n.root === s.musicRoot && n.voiceKind === "segment" && n.voice !== e.voice;
    const p = tl!.preview(s.schedule.preview(until, tl!.time), { until, stop: entering }),
      n = p.notes.find(entering);
    s.memo.next = {
      key,
      name: n ? s.trackName(n.target, n.segment) : null,
      // Not what the engine has planned beyond it already.
      voices: n ? p.voices.filter((x) => !x.silent && x.id !== e.voice && x.start >= tl!.time && x.start <= n.at) : [],
    };
  }
  return s.memo.next;
}

// Where on its piece's bar a change takes effect: one already planned, one
// held back, one just made, the option pointed at. Seconds into the entry.
function landings(s: MusicSession, e: SessionEntry, current: boolean) {
  if (!current || !s.timeline || s.finished) return [];
  const tl = s.timeline,
    out: {kind: string; at: number}[] = [],
    add = (kind: string, t: number | null | undefined) => t != null && t >= e.origin && sec(t - e.origin) <= e.duration && out.push({ kind, at: sec(t - e.origin) });
  add("planned", e.leaveAt ?? s.musicLane()?.pending?.boundary);
  const held = s.schedule.held;
  if (held && (held.kind === "input" || held.entry === e.index)) add("held", held.heard);
  if (s.applied && s.applied.index === e.index && tl.time - s.applied.at < SHOWN) add("applied", s.applied.at);
  const p = s.pointed;
  if (p && p.index === e.index && e.choices.has(p.id) && !s.finishing) {
    const key = JSON.stringify([e.id, p.id, p.when, tl.applied, tl.length, e.leaveAt, s.musicLane()?.pending]);
    if (s.memo.pointed?.key !== key || tl.time < s.memo.pointed.from || tl.time > s.memo.pointed.until) {
      const command = pickCommand(e, p.id),
        v = tl.engine.voices().find((x) => x.id === e.voice);
      const last = p.when === "last" && v ? lastPlan(tl, s.musicRoot, command, Math.min(v.exitAt, v.stopAt)) : null;
      s.memo.pointed = { key, from: tl.time, until: last?.at ?? tl.time + RATE / 4, at: last?.plan.boundary ?? planOf(tl, s.musicRoot, command, tl.time)?.boundary };
    }
    add("pointed", s.memo.pointed.at);
  }
  return out;
}
