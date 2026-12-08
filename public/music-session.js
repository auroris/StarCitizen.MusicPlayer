// Music Logic sessions: the game's interactive music played by the emulator
// (music-engine.js) through an audio host, kept as a log the listener can
// seek, branch, undo, save and download. MusicSession is the layer's one
// public class; this file holds its state and the listener's edits, and
// hands the log to music-session-run.js.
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
import { MARGIN, fromSeconds, toSeconds as sec } from "./music-engine.js";
import { Catalog } from "./music-engine-catalog.js";
import { MUSIC, eventEffects } from "./music-logic.js";
import { completeSync, impliedSync, initialSync, logicOnly, setupBundles, startEvents } from "./music-advisor.js";
import { list } from "./wwise.js";
import { CONTINUE, FINISH, Record } from "./music-session-record.js";
import * as run from "./music-session-run.js";
import * as names from "./music-session-names.js";
import { readLog, versionNote, writeLog } from "./music-session-log.js";
import { natural, shift } from "./music-session-voices.js";
import { copySync, diffSync, hostSync, noChange, sameSync } from "./music-session-sync.js";
import { Schedule, inputTiming, latest, pickCommand, planOf } from "./music-session-schedule.js";
import { libraryRoute } from "./music-session-start.js";
import * as transport from "./music-session-transport.js";
import * as playback from "./music-session-playback.js";
import * as view from "./music-session-view.js";
import * as undo from "./music-session-undo.js";
import * as removal from "./music-session-remove.js";
import { auditionPlan, endAudition, startAudition, tickAudition } from "./music-session-audition.js";

const LOG_SIZE = 400; // history lines kept
const TIMINGS = ["now", "beat", "bar", "last"];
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
    this.lastGesture = null;
    this.phase = "setup";
    this.chosen = { groups: {}, parameters: {} };
    this.library = null;
    this.log = [];
    this.busy = null;
    this.renderToken = 0;
    this.transitioning = false;
    this.transportGen = 0;
    this.epochs = 0;
    this.gestures = 0;
    this.active = false;
    this.logic = new Map();
    this.startRoots = new Map(
      this.starts.map(({ id }) => [
        id,
        [...new Set(eventEffects(id, nodes).filter((e) => e.kind === "play" && MUSIC.has(nodes[e.id]?.type)).map((e) => e.id))],
      ]),
    );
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
      finishing: null, // a Finish playing out (music-session-playback.js)
      applied: null, // the change just made, marked for a moment
      trial: null, // an audition playing (music-session-audition.js)
      pointed: null, // the option the view points at
      considered: [], // what the auditions pointed at would play, newest first
      parked: null, // where a stopped session plays from
      stalled: false, // waiting for the first audio
      moved: false, // the playhead moved while not playing
      p: 0, // the host's clock at the last tick
      base: 0,
      told: null, // the game sync the host last got
      memo: {},
      removals: null, // trial replays of removing a history line (music-session-remove.js)
    });
  }

  // ── Setup ──────────────────────────────────────────────────────────────
  setupRoots() {
    this.roots = this.startRoots.get(this.startEvent) ?? [];
    this.musicRoot = this.roots.find((r) => !this.isLogic(r)) ?? null;
    this.baseline = this.startEvent
      ? initialSync(this.startEvent, this.nodes, this.segments, this.media, this.settings)
      : { groups: {}, parameters: {} };
    this.setupState = this.setupSync();
  }
  setupSync() {
    const merged = {
      groups: { ...this.baseline.groups, ...this.chosen.groups },
      parameters: { ...this.baseline.parameters, ...this.chosen.parameters },
    };
    return this.complete(merged, Object.entries(this.chosen.groups));
  }
  // Fills in what the game would have set, unless that undoes a value the
  // listener picked.
  complete(sync, keep = []) {
    if (!this.musicRoot) return sync;
    const filled = completeSync(this.musicRoot, this.nodes, sync, this.settings);
    return keep.every(([g, v]) => (filled.groups[g] ?? "") === (v ?? "")) ? filled : sync;
  }
  isLogic(id) {
    if (!this.logic.has(id)) this.logic.set(id, logicOnly(id, this.nodes, this.segments, this.media));
    return this.logic.get(id);
  }
  setStartEvent(id) {
    if (id === this.startEvent) return;
    this.reset();
    this.startEvent = id;
    this.chosen = { groups: {}, parameters: {} };
    this.library = null;
    this.setupRoots();
  }
  // The start event and route that reach a Library piece, or null; begin()
  // takes it.
  libraryStart(segmentId, sync) {
    if (!this.segments.has(segmentId) || !this.nodes[segmentId] || this.catalog.silent(segmentId)) return null;
    const implied = impliedSync(segmentId, this.nodes, sync, this.settings);
    return libraryRoute(this.nodes, this.settings, this.startMusic(), segmentId, [sync, implied]);
  }
  // Each start event with the music root it plays, looked up as needed.
  *startMusic() {
    for (const [event, roots] of this.startRoots) yield [event, roots.find((id) => !this.isLogic(id))];
  }
  // When a change made under Game Inputs takes effect: "now", or held back
  // for the next beat or bar of the piece playing, or for its last decision
  // point. This transport setting is not logged. Changes already held back
  // are timed again by it: made now, or held for the point it names. They
  // stay the one undo step they were.
  setInputTiming(when) {
    if (!TIMINGS.includes(when) || when === this.inputWhen) return;
    this.inputWhen = when;
    const h = this.queued;
    if (!h) return;
    this.safely(() => {
      endAudition(this);
      this.place(h.diff, h.ids, h.command.gesture);
    });
  }

  // ── Game Inputs ────────────────────────────────────────────────────────
  // The inputs as they will stand once the changes held back are made.
  effective() {
    return this.schedule.over(this.sync);
  }
  setCondition(group, value) {
    this.safely(() => {
      const base = this.effective(),
        next = copySync(base);
      if (value) next.groups[group] = value;
      else delete next.groups[group];
      const changed = this.complete(next, [[group, value || undefined]]);
      if (sameSync(changed, base)) return;
      if (value) this.chosen.groups[group] = value;
      else delete this.chosen.groups[group];
      if (!this.timeline) return void (this.setupState = changed);
      this.edit(diffSync(this.sync, changed), [group]);
    });
  }
  // `gesture`: one object for the whole of a slider drag, so it is one
  // history line and one undo step.
  setParameter(id, value, gesture) {
    this.safely(() => {
      const base = this.effective(),
        next = copySync(base);
      if (value == null) delete next.parameters[id];
      else next.parameters[id] = Number(value);
      // A switch driven by this parameter follows it again.
      const driven = (g) => this.settings.switchGroups?.[g]?.parameter === id;
      for (const g of Object.keys(next.groups)) if (driven(g)) delete next.groups[g];
      if (sameSync(next, base)) return;
      if (value == null) delete this.chosen.parameters[id];
      else this.chosen.parameters[id] = Number(value);
      for (const g of Object.keys(this.chosen.groups)) if (driven(g)) delete this.chosen.groups[g];
      if (!this.timeline) return void (this.setupState = next);
      if (gesture) gesture.id ??= ++this.gestures;
      this.edit(diffSync(this.sync, next), [id], gesture?.id);
    });
  }
  // A game input at the playhead, or held back by the listener's timing
  // (with whatever was already held back). One that moves the music takes
  // the place of a Finish picked for the piece: the music is to go on.
  edit(diff, ids, gesture) {
    endAudition(this);
    if (gesture == null || gesture !== this.lastGesture) this.checkpoint();
    this.lastGesture = gesture ?? null;
    const was = this.schedule.held;
    this.place(diff, [...new Set([...(was?.kind === "input" ? was.ids : []), ...ids])], gesture);
  }
  // Makes the change `diff` (of the inputs `ids`) at the playhead, or holds
  // it back by the listener's timing, in place of whatever was held back.
  place(diff, ids, gesture) {
    const index = this.at().index,
      probe = { type: "setGameSync", ...diff };
    this.schedule.release();
    if (noChange(diff)) return this.settle();
    this.schedule.giveWay(ids);
    const lead = this.entries[index];
    this.branch(this.timeline.time);
    const e = this.entries[index],
      carry = !!e && this.selectedOf(e) === FINISH && !!planOf(this.timeline, this.musicRoot, probe, this.timeline.time);
    if (carry && this.finishing) playback.unfinish(this);
    const command = { ...probe, by: "input", input: ids, ...(gesture != null && { gesture }) },
      later = this.phase === "stopped" || this.finishing ? null : inputTiming(this.timeline, this.musicRoot, this.catalog, this.inputWhen, probe);
    // Held back, it takes the Finish's place when it is made (fire()).
    if (later) this.schedule.hold({ kind: "input", ...later, diff, ids, command, ...(carry && { carry: e.index }) });
    else this.change(command, carry ? e.index : null);
    this.keepEntry(lead, index);
    this.settle();
  }
  // `carry`: the entry whose Finish the change takes the place of, which it
  // logs a Continue for, marked as its own (carried: no line of its own, and
  // it goes with the change: music-session-remove.js).
  change(command, carry = null) {
    this.apply(command);
    this.applied = { index: this.record.current()?.index ?? -1, at: this.timeline.time };
    const e = this.entries[carry];
    if (e?.picked && e.pick === FINISH) this.mark({ entry: carry, id: CONTINUE, carried: true });
  }
  // What the game does on its own, as a logged command at the playhead.
  inject(command) {
    this.safely(() => {
      if (!this.timeline) return;
      const index = this.at().index,
        lead = this.entries[index];
      this.schedule.release("pick");
      this.branch(this.timeline.time);
      this.apply({ ...command, by: "game" });
      this.keepEntry(lead, index);
      this.settle();
    });
  }

  // A change in a piece's lead-in keeps the piece's entry (`lead`, entry
  // `index` before the change); see music-session-run.js.
  keepEntry(lead, index) {
    run.keepEntry(this.runDeps, this, lead, index, this.schedule);
  }

  // ── Picks ──────────────────────────────────────────────────────────────
  // when "last": the change is held back so the piece plays up to the last
  // point from which it can still be heard before the piece ends.
  choose(index, id, when = "soon") {
    return this.safely(() => this.pick(index, id, when));
  }
  pick(index, id, when = "soon", again = false) {
    endAudition(this);
    const e = this.entries[index];
    if (!e || !e.options.some((o) => o.id === id)) return;
    const current = this.phase === "setup" ? -1 : this.at().index;
    const resume = this.phase === "stopped" && this.finished?.index === index && index === current;
    const hold = when === "last" && e.choices.has(id) && index === current && this.phase !== "stopped" && !this.finishing;
    if (!resume && !hold && e.picked && e.pick === id && this.schedule.held?.kind !== "pick") return;
    if (!again) this.checkpoint();
    if (hold)
      return this.holdPick(index, id) ? undefined : this.pick(index, id, "soon", true);
    this.schedule.release();
    if (resume) return this.resume(e, id);
    if (this.finishing?.index === index && id !== FINISH) playback.unfinish(this);
    // The entry must exist where the pick is logged.
    const T = Math.max(index === current ? this.timeline.time : this.entryTime(e, 0), e.enteredAt + 1),
      move = T !== this.timeline.time;
    if (move) playback.leave(this);
    this.branch(T);
    this.choice(index, id);
    if (move) transport.playFrom(this, index, 0);
    else this.settle();
  }
  // An option is a plain game-input change at the playhead; every pick is
  // also a session mark for the view.
  choice(index, id, resume = false) {
    const e = this.entries[index];
    if (e.choices.has(id)) {
      this.apply(pickCommand(e, id));
      this.applied = { index, at: this.timeline.time };
    }
    this.mark({ entry: index, id, ...(resume && { resume: true }) });
  }
  // After a finish: Continue goes on from the piece's exit cue, another
  // option applies its inputs there, Finish plays the piece again.
  async resume(e, id) {
    if (id === FINISH) {
      this.parked = { index: e.index, seconds: 0 };
      return this.playPause();
    }
    if (this.transitioning) return;
    const f = this.finished,
      same = (g) => g?.voice === f.voice && g.exitAt === f.exitAt;
    const gen = ++this.transportGen;
    this.transitioning = "starting";
    try {
      await (this.active ? this.host.resume() : this.host.activate());
      if (gen !== this.transportGen || !same(this.finished)) return;
      this.active = true;
    } finally {
      if (gen === this.transportGen) this.transitioning = false;
    }
    if (this.timeline.time < f.exitAt) this.position(f.exitAt);
    this.branch(this.timeline.time);
    this.choice(e.index, id, true);
    this.phase = "playing";
    this.parked = null;
    this.note("choice", "Continuing after " + e.name);
    playback.restart(this, MARGIN, { skip: new Set([f.voice]) });
  }
  // Holds a pick back for the last decision point of its piece. False when
  // waiting would gain nothing: the change leads nowhere new, or even now it
  // is too late for this piece.
  holdPick(index, id) {
    if (this.schedule.pickFor(index) === id) return true;
    this.schedule.release();
    this.branch(this.timeline.time);
    const e = this.entries[index],
      v = this.timeline.engine.voices().find((x) => x.id === e?.voice),
      command = v && pickCommand(e, id),
      found = v && latest(this.timeline, this.musicRoot, command, Math.min(v.exitAt, v.stopAt));
    if (!found) return false;
    this.schedule.hold({ kind: "pick", ...found, entry: index, option: id, command });
    if (this.phase === "playing") playback.feedHost(this);
    return true;
  }
  // The view points at an option before picking it: { index, id, when }.
  point(p) {
    this.pointed = p ?? null;
  }
  // A Game Input change held back to take the place of a Finish has the
  // music go on already.
  selectedOf(e) {
    return this.schedule.pickFor(e.index) ?? (this.schedule.carries(e.index) ? CONTINUE : e.picked ? e.pick : this.defaultOf(e));
  }
  // Left alone the music continues, doing whatever the music system would
  // (a piece its playlist repeats goes round again); Finish is only picked.
  defaultOf() {
    return CONTINUE;
  }
  hasFinish(e) {
    return e.options.some((o) => o.id === FINISH);
  }

  // ── Scheduled changes ──────────────────────────────────────────────────
  // The next change the session itself has to make as time passes.
  dueNext() {
    return this.schedule.next(this.record.current());
  }
  // Makes a scheduled change, at the end of the log.
  fire(d) {
    this.schedule.take(d);
    this.branch(this.timeline.time);
    if (d.kind === "pick") this.choice(d.entry, d.option);
    else if (d.kind === "input") this.change(d.command, d.carry ?? null);
    else this.apply(d.command);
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
    undo.checkpoint(this, before);
    const first = this.entries[0];
    this.position(first ? this.entryTime(first, 0) : this.floor);
  }
  // For the status line: the log is from another game version or was
  // recorded by other engine timing rules ("" if neither).
  get logNote() {
    return this.timeline ? versionNote(this.recorded, this.gameVersion, this.rules) : "";
  }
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
    if (this.phase === "stopped" && this.parked) return { index: this.parked.index, seconds: this.parked.shown ?? this.parked.seconds };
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
