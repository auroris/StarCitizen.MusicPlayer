// Music Logic sessions: the game's interactive music played by the emulator
// (music-engine.ts) through an audio host, kept as a log the listener can
// seek, branch, undo, save and download. MusicSession is the layer's one
// public class: a facade over the modules below, holding the session's state
// (`s` to them: they are functions of the session).
//
// The log is the timeline's command list (music-engine-timeline.ts) plus
// the listener's picks (marks): position in the log is simulation time.
// Entries, history lines and voice records are derived from the engine's
// notifications (music-session-record.ts), so re-simulating the same log
// rebuilds the same view. Seeking moves the timeline; acting anywhere but at
// the end of the log truncates what follows (branch). Predictions use the
// engine's preview.
//
// A change is made at the playhead, or scheduled: a pick held back for the
// last decision point, Game Input changes held back for a beat, a bar or
// that point, start settings set again through start-up. The session makes
// those itself when they fall due (music-session-schedule.ts).
//
// The rest of the layer, by responsibility:
//   music-session-inputs.ts     the setup and the listener's input edits
//   music-session-picks.ts      picks, and the scheduled changes made
//   music-session-state.ts      transport and playback state, and its rules
//   music-session-run.ts        the log engine: derive, run, seek, branch
//   music-session-names.ts      event, segment and track names
//   music-session-start.ts      start-up planning and Library handoffs
//   music-session-transport.ts  start, play/pause, stop, reset, seek
//   music-session-playback.ts   the clock and run loop (Finish, the
//                               stop on silence) and what the host is told
//   music-session-voices.ts     voice records per playback epoch
//   music-session-view.ts       the snapshot the view renders
//   music-session-audition.ts   hearing a way on without touching the log
//   music-session-undo.ts       undo and redo
//   music-session-remove.ts     taking one of the listener's events out
//   music-session-needs.ts      which of them the music probably depends on
//   music-session-log.ts        saved logs
//   music-session-points.ts     decision points
//   music-session-sync.ts       game-sync value helpers
import type { Catalog as CatalogData, GameSyncSettings, Media, Segment } from "../../../types/catalog.d.ts";
import type { GameSync, Nodes } from "../../audio/wwise.ts";
import type { MusicHost } from "../host/host.ts";
import type { MusicTimeline } from "../engine/timeline.ts";
import type { Handoff, HistoryLine, Layers, SessionEntry, SessionMark } from "../../../types/music-session.d.ts";
import type { Epoch, PlaybackVoice } from "./voices.ts";
import type { Audition } from "./audition.ts";
import type { PointedOption } from "../../../types/live.d.ts";
import type { EngineVoice, LoggedCommand } from "../engine/engine.ts";
import type { ScheduleChange } from "./schedule.ts";
import { fromSeconds, toSeconds as sec, type EngineCommand } from "../engine/engine.ts";
import { Catalog } from "../engine/catalog.ts";
import { playlistContains } from "../model.ts";
import type { Piece } from "../pathbuilder/links.ts";
import { setupBundles, startEvents } from "../advisor.ts";
import { list } from "../../audio/wwise.ts";
import { CONTINUE, FINISH, Record as SessionRecord } from "./record.ts";
import * as run from "./run.ts";
import * as names from "./names.ts";
import { readLog, versionNote, writeLog } from "./log.ts";
import { natural, shift } from "./voices.ts";
import { copySync, hostSync, type SyncState, type SyncChange } from "./sync.ts";
import { Schedule } from "./schedule.ts";
import * as inputs from "./inputs.ts";
import * as picks from "./picks.ts";
import * as transport from "./transport.ts";
import * as playback from "./playback.ts";
import * as view from "./view.ts";
import * as undo from "./undo.ts";
import * as removal from "./remove.ts";
import { auditionPlan, startAudition, tickAudition } from "./audition.ts";
import { cancelRoute, type Route } from "./route.ts";
import { shownAt } from "./state.ts";

const LOG_SIZE = 400; // history lines kept
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export class MusicSession {
  route: Route | null = null;
  routeStatus = "";
  declare host: MusicHost;
  declare roots: number[];
  declare musicRoot: number | null;
  declare baseline: SyncState;
  declare setupState: SyncState;
  declare nodes: Nodes;
  declare segments: Map<number, Segment>;
  declare media: CatalogData["media"];
  declare settings: Partial<GameSyncSettings>;
  declare gameVersion: string;
  declare inLibrary: (id: number) => boolean;
  declare random: () => number;
  declare onError: (error: unknown) => void;
  declare catalog: Catalog;
  declare clock: () => number;
  declare label: (id: number) => string;
  declare eventNames: Map<number, string>;
  declare bundles: ReturnType<typeof setupBundles>;
  declare starts: { id: number; name: string }[];
  declare startEvent: number | null;
  declare inputWhen: string;
  declare undos: undo.UndoState[];
  declare redos: undo.UndoState[];
  declare lastGesture: number | null;
  declare phase: "setup" | "playing" | "paused" | "stopped";
  declare chosen: SyncState;
  declare library: { segmentId: number; sync: SyncState } | null;
  declare log: { kind: string; at: number; text: string }[];
  declare busy: string | null;
  declare renderToken: number;
  declare awaiting: "start" | "pause" | null;
  declare transportGen: number;
  declare epochs: number;
  declare gestures: number;
  declare active: boolean;
  declare logic: Map<number, boolean>;
  declare startRoots: Map<number, number[]>;
  declare timeline: MusicTimeline | null;
  declare record: SessionRecord | null;
  declare marks: SessionMark[];
  declare head: number;
  declare seed: number;
  declare handoff: Handoff | null;
  declare recorded: string | null;
  declare rules: number | null;
  declare floor: number;
  declare schedule: Schedule;
  declare epoch: (Epoch & { lead: number }) | null;
  declare ringing: PlaybackVoice[];
  declare finishing: (run.Finish & {prep: number}) | null;
  declare applied: { index: number; at: number } | null;
  declare trial: Audition | null;
  declare pointed: PointedOption | null;
  declare considered: {segment: number; takes: Record<number, number> | null; offset: number}[];
  declare parked: { index: number; seconds: number; shown?: number } | null;
  declare stalled: boolean;
  declare moved: boolean;
  declare p: number;
  declare base: number;
  declare told: string | null;
  declare memo: {
    warning?: { key: string; text: string };
    parameters?: { key: string; list: { id: number; initial: number; min: number; max: number }[] };
    next?: { key: string; name: string | null; voices: EngineVoice[] };
    pointed?: { key: string; from: number; until: number; at?: number | null };
    lookahead?: { key: string; time: number };
    prewarm?: string;
  };
  declare removals: removal.RemovalCache | null;

  // gameVersion: what the music data is from, as shown ("LIVE / 4.10…"); a
  // log is saved with the one it was recorded with.
  constructor({ host, nodes, segments, media = {}, events = [], settings = {}, gameVersion = "", label, inLibrary = () => false, random = Math.random, clock, onError = (e: unknown) => console.error(e) }: { host: MusicHost; nodes: Nodes; segments: Map<number, Segment>; media?: Record<number, Media>; events?: { id: number; name: string }[]; settings?: Partial<GameSyncSettings>; gameVersion?: string; label?: (id: number) => string; inLibrary?: (id: number) => boolean; random?: () => number; clock?: () => number; onError?: (error: unknown) => void }) {
    Object.assign(this, { host, nodes, segments, media, settings, gameVersion, inLibrary, random, onError });
    this.catalog = new Catalog({ nodes, segments, media, settings });
    this.clock = clock ?? (() => host.now());
    this.label = label ?? (() => "");
    this.eventNames = new Map(list(events).map((e) => [e.id, e.name]));
    this.bundles = setupBundles(events, nodes);
    this.starts = startEvents(events, nodes);
    this.startEvent = this.starts[0]?.id ?? null;
    this.inputWhen = "now";
    this.undos = [];
    this.redos = [];
    this.lastGesture = null; // the slider drag the last input edit was part of (music-session-undo.ts)
    this.phase = "setup";
    this.chosen = { groups: {}, parameters: {} };
    this.library = null;
    this.log = [];
    this.busy = null;
    this.renderToken = 0;
    this.awaiting = null; // the transport's wait for the host (music-session-state.ts)
    this.transportGen = 0;
    this.epochs = 0;
    this.gestures = 0;
    this.active = false;
    this.logic = new Map();
    this.startRoots = inputs.startRoots(this.starts, nodes);
    this.clear();
    this.setupRoots();
  }
  // The state of one log and its playback.
  clear() {
    this.route = null;
    this.routeStatus = "";
    Object.assign(this, {
      timeline: null,
      record: null,
      marks: [],
      head: 0, // the end of the log
      seed: 0,
      handoff: null, // a Library handoff's piece: { at, entered, segment }
      recorded: null, // the game version the log was recorded with, if known
      rules: null, // the engine's timing rules (REVISION) it was recorded by, if known
      floor: 0, // nothing before this is played
      schedule: new Schedule(),
      epoch: null,
      ringing: [], // voices of an earlier epoch ringing out
      // Playback's state and the rules between its parts: music-session-state.ts.
      finishing: null, // a Finish playing out (music-session-playback.ts)
      applied: null, // the change just made, marked for a moment
      trial: null, // an audition playing (music-session-audition.ts)
      pointed: null, // the option the view points at
      considered: [], // what the auditions pointed at would play, newest first
      parked: null, // a stopped session's playhead: { index, seconds (Play), shown? (shown) }
      stalled: false, // waiting for the first audio
      moved: false, // the playhead moved while not playing
      p: 0, // the host's clock at the last tick
      base: 0,
      told: null, // the game sync the host last got
      memo: {},
      removals: null, // trial replays of removing a history line (music-session-remove.ts)
    });
  }

  // ── Setup and Game Inputs (music-session-inputs.ts) ────────────────────
  setupRoots() {
    inputs.setupRoots(this);
  }
  setupSync() {
    return inputs.setupSync(this);
  }
  complete(sync: SyncState, keep?: [string | number, number | undefined][]) {
    return inputs.complete(this, sync, keep);
  }
  isLogic(id: number) {
    return inputs.isLogic(this, id);
  }
  setStartEvent(id: number) {
    inputs.setStartEvent(this, id);
  }
  libraryStart(segmentId: number, sync: GameSync) {
    return inputs.libraryStart(this, segmentId, sync);
  }
  setInputTiming(when: string) {
    inputs.setInputTiming(this, when);
  }
  // The inputs as they will stand once the changes held back are made.
  effective() {
    return this.schedule.over(this.sync);
  }
  setCondition(group: number, value?: number | null) {
    inputs.setCondition(this, group, value);
  }
  setParameter(id: number, value: number | null, gesture?: { id?: number }) {
    inputs.setParameter(this, id, value, gesture);
  }
  place(diff: SyncChange, ids: number[], gesture?: number) {
    inputs.place(this, diff, ids, gesture);
  }
  change(command: EngineCommand, carry?: number | null) {
    inputs.change(this, command, carry);
  }
  inject(command: EngineCommand) {
    inputs.inject(this, command);
  }
  // A change in a piece's lead-in keeps the piece's entry (`lead`, entry
  // `index` before the change); see music-session-run.ts.
  keepEntry(lead: SessionEntry | undefined, index: number) {
    run.keepEntry(this.runDeps, this, lead, index, this.schedule);
  }

  // ── Picks and scheduled changes (music-session-picks.ts) ───────────────
  choose(index: number, id: string, when = "soon") {
    if (this.route && this.entries[index]?.options.some(o => o.id === id)) {
      this.step("pick");
      return this.safely(() => picks.pick(this,index,id,when,true));
    }
    return this.safely(() => picks.pick(this, index, id, when));
  }
  pick(index: number, id: string, when?: string, again?: boolean) {
    return picks.pick(this, index, id, when, again);
  }
  // The view points at an option before picking it: { index, id, when }.
  point(p: PointedOption | null) {
    this.pointed = p ?? null;
  }
  selectedOf(e: SessionEntry) {
    const selected = picks.selectedOf(this, e);
    return this.route && e.index >= this.route.entry && selected === FINISH ? CONTINUE : selected;
  }
  // Left alone the music continues, doing whatever the music system would
  // (a piece its playlist repeats goes round again); Finish is only picked.
  defaultOf() {
    return CONTINUE;
  }
  hasFinish(e: SessionEntry) {
    return e.options.some((o) => o.id === FINISH);
  }
  // The next change the session itself has to make as time passes.
  dueNext() {
    return this.schedule.next(this.record!.current());
  }
  fire(d: ScheduleChange) {
    picks.fire(this, d);
  }

  // ── The log (music-session-run.ts) ─────────────────────────────────────
  // What the log engine works with; the session is its state slice.
  get runDeps() {
    return { catalog: this.catalog, musicRoot: this.musicRoot, makeRecord: (o: ConstructorParameters<typeof SessionRecord>[1]) => new SessionRecord(this, o) };
  }
  newTimeline(seed: number, commands: LoggedCommand[] = []) {
    return run.newTimeline(this.runDeps, seed, commands);
  }
  newRecord(options: ConstructorParameters<typeof SessionRecord>[1] = {}) {
    return run.newRecord(this.runDeps, this, options);
  }
  // Re-simulates a log from its start.
  derive(commands: LoggedCommand[], marks: SessionMark[], upTo: number, { seed = this.seed, floor = run.recordFloor(this), layers, bounded = false }: { seed?: number; floor?: number; layers?: Map<number, Layers>; bounded?: boolean | { steps: number } } = {}) {
    return run.derive(this.runDeps, commands, marks, upTo, { seed, floor, layers, bounded });
  }
  runTo(tl: MusicTimeline, record: SessionRecord, to: number, bounded = false) {
    run.runTo(this.runDeps, tl, record, to, bounded);
  }
  advanceTo(target: number) {
    run.advanceTo(this.runDeps, this, target);
  }
  position(T: number) {
    run.position(this.runDeps, this, T, this.schedule);
  }
  branch(T: number) {
    run.branch(this.runDeps, this, T);
  }
  apply(command: EngineCommand) {
    run.apply(this, command);
  }
  mark(m: Omit<SessionMark, "at">) {
    run.mark(this, m);
  }
  // Before the log changes by `path`: an undo step or not (music-session-undo.ts).
  step(path: string, options?: Parameters<typeof undo.step>[2]) {
    undo.step(this, path, options);
    if (this.route && ["pick", "input", "reset", "remove", "cancel"].includes(path)) cancelRoute(this);
  }
  // After a change at the playhead: what falls due now happens now.
  settle() {
    if (this.phase !== "stopped" && !this.finishing) run.catchUp(this.runDeps, this);
    if (this.phase === "playing") playback.feedHost(this);
  }
  entryTime(e: SessionEntry, seconds: number) {
    return Math.max(this.floor, e.origin + fromSeconds(seconds));
  }

  // ── Transport (music-session-transport.ts) ─────────────────────────────
  beginPiece(piece: Piece) {
    const start = this.libraryStart(piece.segment, piece.sync);
    const event = start?.event ?? this.startEvent;
    if (event == null || !this.catalog.audible(piece.segment)) return;
    const target = playlistContains(this.nodes[piece.target], piece.segment) ? piece.target : piece.segment;
    return this.begin({ event, segmentId: piece.segment, sync: piece.sync, exactTarget: target, direct: !start });
  }
  begin(start?: Parameters<typeof transport.begin>[1]) {
    return transport.begin(this, start);
  }
  playPause() {
    return transport.playPause(this);
  }
  pause() {
    return transport.pause(this);
  }
  stop() {
    cancelRoute(this);
    transport.stop(this);
  }
  reset() {
    transport.reset(this);
  }
  seek(index: number, seconds?: number) {
    cancelRoute(this);
    transport.seek(this, index, seconds);
  }
  seekLog(seconds: number) {
    cancelRoute(this);
    transport.seekLog(this, seconds);
  }
  tick(now = this.clock()) {
    if (this.trial) return void this.safely(() => tickAudition(this, now));
    playback.tick(this, now);
  }
  // Hears where a way on leads, the log left as it is (see
  // music-session-audition.ts). Asking again for the one playing stops it;
  // anything else the listener does ends it first.
  audition(index: number, id: string, when?: string) {
    return startAudition(this, index, id, when);
  }
  // The listener points at an option's audition ({ index, id, when }): what
  // it would play is decoded ahead, and stays so with the others pointed at
  // until the options change or their window closes (consider(null)).
  consider(p: PointedOption | null) {
    if (!p) {
      this.considered = [];
      return void this.host.prewarm([], "hover");
    }
    if (!this.timeline || this.trial) return;
    const plan = this.safely(() => auditionPlan(this, p.index, p.id, p.when));
    if (!plan) return;
    // Each piece once, as this audition would enter it; the newest first.
    const found = new Map();
    for (const v of plan.voices) {
      const key = JSON.stringify([v.segment, v.takes]);
      if (!found.has(key)) found.set(key, { segment: v.segment, takes: v.takes, offset: v.offset + Math.max(0, plan.from - v.start) });
    }
    for (const i of this.considered) {
      const key = JSON.stringify([i.segment, i.takes]);
      if (!found.has(key)) found.set(key, i);
    }
    this.considered = [...found.values()].slice(0, 24);
    this.host.prewarm(this.considered, "hover");
  }
  // True while there is something to keep ticking for.
  get sounding() {
    return this.phase === "playing" || !!this.trial;
  }
  forget() {
    this.host.forget();
  }

  // ── Saved logs, undo, downloads ────────────────────────────────────────
  saveLog() {
    if (!this.timeline) throw Error("There is no log to save.");
    return writeLog(this);
  }
  // `bounded`: the replay's limit (music-session-run.ts). A file's is only
  // against a log the engine never gets through: a long log, or a slow
  // machine, is no reason to refuse one. The autosave's own session has none.
  loadLog(text: string, { bounded = { steps: run.LOAD_STEPS } }: { bounded?: boolean | { steps: number } } = {}) {
    const data = readLog(text, this),
      // A log that does not load leaves undo and redo as they were.
      before = undo.kept(this);
    undo.adopt(this, data, bounded);
    undo.step(this, "load", { before });
    const first = this.entries[0];
    this.position(first ? this.entryTime(first, 0) : this.floor);
  }
  // For the status line: the log is from another game version or was
  // recorded by other engine timing rules ("" if neither).
  get logNote() {
    return this.timeline ? versionNote(this.recorded, this.gameVersion, this.rules) : "";
  }
  // Keeps the state to undo to; the paths that change the log go through
  // step() instead, which says whether they are a step.
  checkpoint() {
    undo.checkpoint(this);
  }
  // Taking the event behind one of the listener's history lines (an input
  // change or a pick) out of the log (see music-session-remove.ts). The
  // trial says what that would do, and changes nothing; remove() does it.
  removal(line: HistoryLine) {
    return this.safely(() => removal.removal(this, line)) ?? null;
  }
  remove(line: HistoryLine) {
    return removal.remove(this, line);
  }
  // Cancels a Game Input change held back: input `id` of it, or all of it.
  cancelHeld(id?: number) {
    this.safely(() => removal.cancelHeld(this, id));
  }
  undo() {
    this.safely(() => undo.revert(this, this.undos, this.redos));
  }
  redo() {
    this.safely(() => undo.revert(this, this.redos, this.undos));
  }
  // Downloads re-simulate the log and mix every voice that sounded, with
  // the game-sync changes as they happened. A log a Finish ends plays that
  // piece out, and nothing that would have followed it.
  async render({ Renderer, Context, rate }: Pick<NonNullable<Parameters<MusicHost["render"]>[0]>, "Renderer" | "Context" | "rate"> = {}) {
    const token = ++this.renderToken;
    this.busy = "Rendering the log…";
    try {
      const d = this.derive(this.timeline!.commands, this.marks, this.head);
      const f = d.finish;
      // Times count from where the log starts (a Library handoff's piece).
      const from = { n: 0, from: this.floor, offset: -this.floor };
      const voices = d.record
        .sounded(this.head)
        .filter((v) => !v.silent && v.start >= this.floor && (!f || v.id === f.voice || v.entryAt < f.exitAt))
        .map((v) => shift(v.id === f?.voice ? natural(v) : v, from));
      const changes = d.record.syncChanges;
      const initial = changes.findLast((c) => c.at <= this.floor)?.sync ?? { groups: {}, parameters: {} };
      return await this.host.render({
        voices,
        syncChanges: changes.filter((c) => c.at > this.floor).map((c) => ({ at: c.at - this.floor, sync: hostSync(c.sync, -this.floor) })),
        initialSync: hostSync(initial, -this.floor),
        Context,
        Renderer,
        rate,
      });
    } finally {
      if (token === this.renderToken) this.busy = null;
    }
  }

  // ── What the view reads (music-session-view.ts) ────────────────────────
  snapshot() {
    return view.snapshot(this);
  }
  records() {
    return view.records(this.entries);
  }
  get sync() {
    return copySync(this.timeline ? this.timeline.engine.gameSync() : this.setupState);
  }
  get entries(): SessionEntry[] {
    return this.record?.entries ?? [];
  }
  get index() {
    return this.at().index;
  }
  // The Game Input changes held back ({ diff, ids, at, heard }), or null.
  get queued() {
    const h = this.schedule.held;
    return h?.kind === "input" ? h : null;
  }
  // What the Library needs to open an entry's piece as it was heard here:
  // the piece and the game state last in force during it.
  libraryPiece(index: number) {
    const e = this.entries[index];
    if (!e || !this.inLibrary(e.segmentId)) return null;
    const live = index === this.at().index && this.phase !== "setup";
    return { segmentId: e.segmentId, sync: live ? this.sync : copySync(e.changes.at(-1)?.sync ?? e.record.sync) };
  }
  // The Finish that stopped the music ({ index, voice, exitAt, endAt }), or
  // null: derived from the log, the phase and the playhead (see
  // music-session-playback.ts), so it holds however the session got there.
  get finished() {
    return playback.finishedOf(this);
  }
  get finishedAt() {
    return this.finished?.index ?? null;
  }
  // The simulation can run a little ahead of what is heard (a handoff's
  // pre-entry, events processed as they fall due); the view follows the ear.
  displayTime() {
    const tl = this.timeline,
      e = this.epoch,
      f = this.finishing;
    if (!e || this.moved) return tl!.time;
    const t = this.p - e.offset;
    return f ? Math.min(Math.max(tl!.time, t), f.endAt) : clamp(t, Math.min(e.from, tl!.time), tl!.time);
  }
  // Where playback is, or will restart from.
  at() {
    if (this.phase === "setup" || !this.timeline) return { index: -1, seconds: 0 };
    if (this.phase === "stopped" && this.parked) return { index: this.parked.index, seconds: shownAt(this.parked) };
    const es = this.entries,
      t = this.displayTime();
    if (!es.length) return { index: -1, seconds: 0 };
    // An entry takes over when it is first heard: with its lead-in, but not
    // from an origin a "same time" entry puts back where its source began.
    const heard = (e: SessionEntry) => Math.min(Math.max(e.origin, this.record!.voice(e.voice)?.start ?? e.origin), e.enteredAt);
    let i = 0;
    while (i + 1 < es.length && heard(es[i + 1]) <= t) i++;
    return { index: i, seconds: this.record!.secondsAt(es[i], t) };
  }
  shortlist(index: number, segmentId: number) {
    return this.record && this.timeline ? this.record.shortlist(index, segmentId, this.sync, this.timeline.engine) : [];
  }
  layersOf(voiceId: string) {
    return this.epoch ? this.host.layers(this.epoch.n + ":" + voiceId) : null;
  }
  musicLane(engine = this.timeline?.engine) {
    return engine?.lanes().find((l) => l.root === this.musicRoot) ?? null;
  }

  // ── Names and notes ────────────────────────────────────────────────────
  note(kind: string, text: string) {
    const at = this.phase === "setup" ? 0 : Math.max(0, sec(this.p));
    this.log.push({ at, kind, text });
    if (this.log.length > LOG_SIZE) this.log.splice(0, this.log.length - LOG_SIZE);
  }
  eventLabel(id: number) {
    return names.eventLabel(this.eventNames, id);
  }
  segmentName(id: number) {
    return names.segmentName(this.nodes, this.segments, id);
  }
  trackName(target: number | null, segmentId: number) {
    return names.trackName(target == null ? "" : this.label(target), this.segmentName(segmentId));
  }
  // Keeps a fault in one step from reaching the page or stopping the clock.
  safely<T>(fn: () => T): T | undefined {
    try {
      return fn();
    } catch (e) {
      const text = "Something went wrong: " + (e instanceof Error ? e.message : String(e));
      if (this.log.at(-1)?.text !== text) this.note("event", text);
      this.onError?.(e);
    }
  }
}
