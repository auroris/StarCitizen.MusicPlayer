// Music Logic sessions: the game's interactive music played by the emulator
// (music-engine.js) through an audio host, kept as a log the listener can
// seek, branch, undo, save and download. MusicSession is the layer's one
// public class: a facade over the modules below, holding the session's state
// (`s` to them: they are functions of the session).
//
// The log is the timeline's command list (music-engine-timeline.js) plus
// the listener's picks (marks): position in the log is simulation time.
// Entries, history lines and voice records are derived from the engine's
// notifications (music-session-record.js), so re-simulating the same log
// rebuilds the same view. Seeking moves the timeline; acting anywhere but at
// the end of the log truncates what follows (branch). Predictions use the
// engine's preview.
//
// A change is made at the playhead, or scheduled: a pick held back for the
// last decision point, Game Input changes held back for a beat, a bar or
// that point, start settings set again through start-up. The session makes
// those itself when they fall due (music-session-schedule.js).
//
// The rest of the layer, by responsibility:
//   music-session-inputs.js     the setup and the listener's input edits
//   music-session-picks.js      picks, and the scheduled changes made
//   music-session-state.js      transport and playback state, and its rules
//   music-session-run.js        the log engine: derive, run, seek, branch
//   music-session-names.js      event, segment and track names
//   music-session-start.js      start-up planning and Library handoffs
//   music-session-transport.js  start, play/pause, stop, reset, seek
//   music-session-playback.js   the clock and run loop (Finish, the
//                               stop on silence) and what the host is told
//   music-session-voices.js     voice records per playback epoch
//   music-session-view.js       the snapshot the view renders
//   music-session-audition.js   hearing a way on without touching the log
//   music-session-undo.js       undo and redo
//   music-session-remove.js     taking one of the listener's events out
//   music-session-needs.js      which of them the music probably depends on
//   music-session-log.js        saved logs
//   music-session-points.js     decision points
//   music-session-sync.js       game-sync value helpers
import { fromSeconds, toSeconds as sec } from "./music-engine.js";
import { Catalog } from "./music-engine-catalog.js";
import { setupBundles, startEvents } from "./music-advisor.js";
import { list } from "./wwise.js";
import { CONTINUE, FINISH, Record } from "./music-session-record.js";
import * as run from "./music-session-run.js";
import * as names from "./music-session-names.js";
import { readLog, versionNote, writeLog } from "./music-session-log.js";
import { natural, shift } from "./music-session-voices.js";
import { copySync, hostSync } from "./music-session-sync.js";
import { Schedule } from "./music-session-schedule.js";
import * as inputs from "./music-session-inputs.js";
import * as picks from "./music-session-picks.js";
import * as transport from "./music-session-transport.js";
import * as playback from "./music-session-playback.js";
import * as view from "./music-session-view.js";
import * as undo from "./music-session-undo.js";
import * as removal from "./music-session-remove.js";
import { auditionPlan, startAudition, tickAudition } from "./music-session-audition.js";
import { shownAt } from "./music-session-state.js";

const LOG_SIZE = 400; // history lines kept
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export class MusicSession {
  // gameVersion: what the music data is from, as shown ("LIVE / 4.10…"); a
  // log is saved with the one it was recorded with.
  constructor({ host, nodes, segments, media, events = [], settings = {}, gameVersion = "", label, inLibrary = () => false, random = Math.random, clock, onError = (e) => console.error(e) }) {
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
    this.lastGesture = null; // the slider drag the last input edit was part of (music-session-undo.js)
    this.phase = "setup";
    this.chosen = { groups: {}, parameters: {} };
    this.library = null;
    this.log = [];
    this.busy = null;
    this.renderToken = 0;
    this.awaiting = null; // the transport's wait for the host (music-session-state.js)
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
      // Playback's state and the rules between its parts: music-session-state.js.
      finishing: null, // a Finish playing out (music-session-playback.js)
      applied: null, // the change just made, marked for a moment
      trial: null, // an audition playing (music-session-audition.js)
      pointed: null, // the option the view points at
      considered: [], // what the auditions pointed at would play, newest first
      parked: null, // a stopped session's playhead: { index, seconds (Play), shown? (shown) }
      stalled: false, // waiting for the first audio
      moved: false, // the playhead moved while not playing
      p: 0, // the host's clock at the last tick
      base: 0,
      told: null, // the game sync the host last got
      memo: {},
      removals: null, // trial replays of removing a history line (music-session-remove.js)
    });
  }

  // ── Setup and Game Inputs (music-session-inputs.js) ────────────────────
  setupRoots() {
    inputs.setupRoots(this);
  }
  setupSync() {
    return inputs.setupSync(this);
  }
  complete(sync, keep) {
    return inputs.complete(this, sync, keep);
  }
  isLogic(id) {
    return inputs.isLogic(this, id);
  }
  setStartEvent(id) {
    inputs.setStartEvent(this, id);
  }
  libraryStart(segmentId, sync) {
    return inputs.libraryStart(this, segmentId, sync);
  }
  setInputTiming(when) {
    inputs.setInputTiming(this, when);
  }
  // The inputs as they will stand once the changes held back are made.
  effective() {
    return this.schedule.over(this.sync);
  }
  setCondition(group, value) {
    inputs.setCondition(this, group, value);
  }
  setParameter(id, value, gesture) {
    inputs.setParameter(this, id, value, gesture);
  }
  place(diff, ids, gesture) {
    inputs.place(this, diff, ids, gesture);
  }
  change(command, carry) {
    inputs.change(this, command, carry);
  }
  inject(command) {
    inputs.inject(this, command);
  }
  // A change in a piece's lead-in keeps the piece's entry (`lead`, entry
  // `index` before the change); see music-session-run.js.
  keepEntry(lead, index) {
    run.keepEntry(this.runDeps, this, lead, index, this.schedule);
  }

  // ── Picks and scheduled changes (music-session-picks.js) ───────────────
  choose(index, id, when = "soon") {
    return this.safely(() => picks.pick(this, index, id, when));
  }
  pick(index, id, when, again) {
    return picks.pick(this, index, id, when, again);
  }
  // The view points at an option before picking it: { index, id, when }.
  point(p) {
    this.pointed = p ?? null;
  }
  selectedOf(e) {
    return picks.selectedOf(this, e);
  }
  // Left alone the music continues, doing whatever the music system would
  // (a piece its playlist repeats goes round again); Finish is only picked.
  defaultOf() {
    return CONTINUE;
  }
  hasFinish(e) {
    return e.options.some((o) => o.id === FINISH);
  }
  // The next change the session itself has to make as time passes.
  dueNext() {
    return this.schedule.next(this.record.current());
  }
  fire(d) {
    picks.fire(this, d);
  }

  // ── The log (music-session-run.js) ─────────────────────────────────────
  // What the log engine works with; the session is its state slice.
  get runDeps() {
    return { catalog: this.catalog, musicRoot: this.musicRoot, makeRecord: (o) => new Record(this, o) };
  }
  newTimeline(seed, commands = []) {
    return run.newTimeline(this.runDeps, seed, commands);
  }
  newRecord(options = {}) {
    return run.newRecord(this.runDeps, this, options);
  }
  // Re-simulates a log from its start.
  derive(commands, marks, upTo, { seed = this.seed, floor = run.recordFloor(this), layers, bounded = false } = {}) {
    return run.derive(this.runDeps, commands, marks, upTo, { seed, floor, layers, bounded });
  }
  runTo(tl, record, to, bounded = false) {
    run.runTo(this.runDeps, tl, record, to, bounded);
  }
  advanceTo(target) {
    run.advanceTo(this.runDeps, this, target);
  }
  position(T) {
    run.position(this.runDeps, this, T, this.schedule);
  }
  branch(T) {
    run.branch(this.runDeps, this, T);
  }
  apply(command) {
    run.apply(this, command);
  }
  mark(m) {
    run.mark(this, m);
  }
  // Before the log changes by `path`: an undo step or not (music-session-undo.js).
  step(path, options) {
    undo.step(this, path, options);
  }
  // After a change at the playhead: what falls due now happens now.
  settle() {
    if (this.phase !== "stopped" && !this.finishing) run.catchUp(this.runDeps, this);
    if (this.phase === "playing") playback.feedHost(this);
  }
  entryTime(e, seconds) {
    return Math.max(this.floor, e.origin + fromSeconds(seconds));
  }

  // ── Transport (music-session-transport.js) ─────────────────────────────
  begin(start) {
    return transport.begin(this, start);
  }
  playPause() {
    return transport.playPause(this);
  }
  pause() {
    return transport.pause(this);
  }
  stop() {
    transport.stop(this);
  }
  reset() {
    transport.reset(this);
  }
  seek(index, seconds) {
    transport.seek(this, index, seconds);
  }
  seekLog(seconds) {
    transport.seekLog(this, seconds);
  }
  tick(now) {
    if (this.trial) return void this.safely(() => tickAudition(this, now));
    playback.tick(this, now);
  }
  // Hears where a way on leads, the log left as it is (see
  // music-session-audition.js). Asking again for the one playing stops it;
  // anything else the listener does ends it first.
  audition(index, id, when) {
    return startAudition(this, index, id, when);
  }
  // The listener points at an option's audition ({ index, id, when }): what
  // it would play is decoded ahead, and stays so with the others pointed at
  // until the options change or their window closes (consider(null)).
  consider(p) {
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
  // `bounded`: the replay's limit (music-session-run.js). A file's is only
  // against a log the engine never gets through: a long log, or a slow
  // machine, is no reason to refuse one. The autosave's own session has none.
  loadLog(text, { bounded = { steps: run.LOAD_STEPS } } = {}) {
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
  // change or a pick) out of the log (see music-session-remove.js). The
  // trial says what that would do, and changes nothing; remove() does it.
  removal(line) {
    return this.safely(() => removal.removal(this, line)) ?? null;
  }
  remove(line) {
    return removal.remove(this, line);
  }
  // Cancels a Game Input change held back: input `id` of it, or all of it.
  cancelHeld(id) {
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
  async render({ Renderer, Context, rate } = {}) {
    const token = ++this.renderToken;
    this.busy = "Rendering the log…";
    try {
      const d = this.derive(this.timeline.commands, this.marks, this.head);
      const f = d.finish;
      // Times count from where the log starts (a Library handoff's piece).
      const from = { n: 0, offset: -this.floor };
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

  // ── What the view reads (music-session-view.js) ────────────────────────
  snapshot() {
    return view.snapshot(this);
  }
  records() {
    return view.records(this.entries);
  }
  get sync() {
    return copySync(this.timeline ? this.timeline.engine.gameSync() : this.setupState);
  }
  get entries() {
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
  libraryPiece(index) {
    const e = this.entries[index];
    if (!e || !this.inLibrary(e.segmentId)) return null;
    const live = index === this.at().index && this.phase !== "setup";
    return { segmentId: e.segmentId, sync: live ? this.sync : copySync(e.changes.at(-1)?.sync ?? e.record.sync) };
  }
  // The Finish that stopped the music ({ index, voice, exitAt, endAt }), or
  // null: derived from the log, the phase and the playhead (see
  // music-session-playback.js), so it holds however the session got there.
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
    if (!e || this.moved) return tl.time;
    const t = this.p - e.offset;
    return f ? Math.min(Math.max(tl.time, t), f.endAt) : clamp(t, Math.min(e.from, tl.time), tl.time);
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
    const heard = (e) => Math.min(Math.max(e.origin, this.record.voice(e.voice)?.start ?? e.origin), e.enteredAt);
    let i = 0;
    while (i + 1 < es.length && heard(es[i + 1]) <= t) i++;
    return { index: i, seconds: this.record.secondsAt(es[i], t) };
  }
  shortlist(index, segmentId) {
    return this.record.shortlist(index, segmentId, this.sync, this.timeline?.engine);
  }
  layersOf(voiceId) {
    return this.epoch ? this.host.layers(this.epoch.n + ":" + voiceId) : null;
  }
  musicLane(engine = this.timeline?.engine) {
    return engine?.lanes().find((l) => l.root === this.musicRoot) ?? null;
  }

  // ── Names and notes ────────────────────────────────────────────────────
  note(kind, text) {
    const at = this.phase === "setup" ? 0 : Math.max(0, sec(this.p));
    this.log.push({ at, kind, text });
    if (this.log.length > LOG_SIZE) this.log.splice(0, this.log.length - LOG_SIZE);
  }
  eventLabel(id) {
    return names.eventLabel(this.eventNames, id);
  }
  segmentName(id) {
    return names.segmentName(this.nodes, this.segments, id);
  }
  trackName(target, segmentId) {
    return names.trackName(this.label(target), this.segmentName(segmentId));
  }
  // Keeps a fault in one step from reaching the page or stopping the clock.
  safely(fn) {
    try {
      return fn();
    } catch (e) {
      const text = "Something went wrong: " + (e?.message ?? e);
      if (this.log.at(-1)?.text !== text) this.note("event", text);
      this.onError?.(e);
    }
  }
}
