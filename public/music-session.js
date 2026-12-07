// Music Logic sessions: the game's interactive music played by the emulator
// (music-engine.js) through an audio host, kept as a log the listener can
// seek, branch, undo, save and download. MusicSession is the layer's one
// public class; this file holds its state, the listener's edits and the log.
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
//   music-session-start.js      start-up planning and Library handoffs
//   music-session-transport.js  start, play/pause, stop, reset, seek
//   music-session-playback.js   the clock and run loop (Finish, the
//                               stop on silence) and what the host is told
//   music-session-voices.js     voice records per playback epoch
//   music-session-view.js       the snapshot the view renders
//   music-session-audition.js   hearing a way on without touching the log
//   music-session-undo.js       undo and redo
//   music-session-log.js        saved logs
//   music-session-points.js     decision points
//   music-session-sync.js       game-sync value helpers
import { MARGIN, RATE, fromSeconds, toSeconds as sec } from "./music-engine.js";
import { Catalog } from "./music-engine-catalog.js";
import { MusicTimeline } from "./music-engine-timeline.js";
import { MUSIC, eventEffects } from "./music-logic.js";
import { completeSync, impliedSync, initialSync, logicOnly, setupBundles, startEvents } from "./music-advisor.js";
import { list } from "./wwise.js";
import { spaced } from "./library.js";
import { CONTINUE, FINISH, Record } from "./music-session-record.js";
import { readLog, writeLog } from "./music-session-log.js";
import { natural, shift } from "./music-session-voices.js";
import { copySync, diffSync, hostSync, noChange, sameSync } from "./music-session-sync.js";
import { Schedule, inputTiming, latest, pickCommand, planOf } from "./music-session-schedule.js";
import { libraryRoute } from "./music-session-start.js";
import * as transport from "./music-session-transport.js";
import * as playback from "./music-session-playback.js";
import * as view from "./music-session-view.js";
import * as undo from "./music-session-undo.js";
import { endAudition, startAudition, tickAudition } from "./music-session-audition.js";

const INTERVAL = 10 * RATE, // timeline snapshot spacing
  LOG_SIZE = 400; // history lines kept
const TIMINGS = ["now", "beat", "bar", "last"];
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export class MusicSession {
  constructor({ host, nodes, segments, media, events = [], settings = {}, label, inLibrary = () => false, random = Math.random, clock, onError = (e) => console.error(e) }) {
    Object.assign(this, { host, nodes, segments, media, settings, inLibrary, random, onError });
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
      handoff: null, // a Library handoff's piece: { at, entered }
      floor: 0, // nothing before this is played
      schedule: new Schedule(),
      epoch: null,
      ringing: [], // voices of an earlier epoch ringing out
      finishing: null, // a Finish playing out
      finished: null, // the Finish that stopped the music
      applied: null, // the change just made, marked for a moment
      trial: null, // an audition playing (music-session-audition.js)
      pointed: null, // the option the view points at
      parked: null, // where a stopped session plays from
      stalled: false, // waiting for the first audio
      moved: false, // the playhead moved while not playing
      p: 0, // the host's clock at the last tick
      base: 0,
      told: null, // the game sync the host last got
      memo: {},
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
  // point. This transport setting is not logged.
  setInputTiming(when) {
    if (TIMINGS.includes(when)) this.inputWhen = when;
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
    const index = this.at().index,
      probe = { type: "setGameSync", ...diff };
    if (gesture == null || gesture !== this.lastGesture) this.checkpoint();
    this.lastGesture = gesture ?? null;
    const was = this.schedule.held;
    ids = [...new Set([...(was?.kind === "input" ? was.ids : []), ...ids])];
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
    if (later) this.schedule.hold({ kind: "input", ...later, diff, ids, command });
    else this.change(command);
    if (carry) this.mark({ entry: e.index, id: CONTINUE });
    this.keepEntry(lead, index);
    this.settle();
  }
  change(command) {
    this.apply(command);
    this.applied = { index: this.record.current()?.index ?? -1, at: this.timeline.time };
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

  // In a piece's lead-in a change at the playhead comes before the piece has
  // entered, so the log, cut off there, no longer holds it (`lead`, entry
  // `index` before the change): the log is run on to its entry and the
  // playhead put back, unless a scheduled change falls due on the way.
  keepEntry(lead, index) {
    if (!lead || this.entries[index]) return;
    const due = this.dueNext();
    if (due && due.at <= lead.enteredAt) return;
    const T = this.timeline.time;
    this.advanceTo(lead.enteredAt + 1);
    this.position(T);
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
      this.finished = null;
      this.parked = { index: e.index, seconds: 0 };
      return this.playPause();
    }
    if (this.transitioning) return;
    const f = this.finished;
    const gen = ++this.transportGen;
    this.transitioning = "starting";
    try {
      await (this.active ? this.host.resume() : this.host.activate());
      if (gen !== this.transportGen || this.finished !== f) return;
      this.active = true;
    } finally {
      if (gen === this.transportGen) this.transitioning = false;
    }
    this.finished = null;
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
  selectedOf(e) {
    return this.schedule.pickFor(e.index) ?? (e.picked ? e.pick : this.defaultOf(e));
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
    else if (d.kind === "input") this.change(d.command);
    else this.apply(d.command);
  }

  // ── The log ────────────────────────────────────────────────────────────
  newTimeline(seed, commands = []) {
    return new MusicTimeline({ catalog: this.catalog, seed, commands, interval: INTERVAL });
  }
  newRecord(options = {}) {
    return new Record(this, { floor: this.handoff?.entered ?? 0, ...options });
  }
  // Re-simulates a log from its start.
  derive(commands, marks, upTo, { seed = this.seed, floor = this.handoff?.entered ?? 0, layers, bounded = false } = {}) {
    const tl = this.newTimeline(seed, commands);
    const record = new Record(this, { floor, layers });
    this.runTo(tl, record, upTo, bounded);
    for (const m of marks) if (m.at <= upTo) record.mark(m);
    return { tl, record };
  }
  // Steps a timeline to `to`, feeding the record: logged commands at or
  // before it, events before it.
  runTo(tl, record, to, bounded = false) {
    let steps = 0;
    const deadline = bounded ? performance.now() + 2000 : Infinity;
    const music = this.musicRoot;
    for (;;) {
      const t = tl.next();
      if (t == null) break;
      const command = tl.log[tl.applied]?.at === t;
      if (command ? t > to : t >= to) break;
      if (bounded && (++steps > 100000 || performance.now() > deadline)) throw Error("Music log exceeds the replay limit.");
      const r = tl.step();
      record.feed(r, tl.engine);
      if (r.notes.some((n) => n.kind === "pieceEntered" && n.root === music)) tl.mark();
    }
    if (to > tl.time) tl.advance(to);
  }
  // Playback: behind the end of the log the timeline replays; at the end it
  // runs on and the record grows.
  advanceTo(target) {
    const tl = this.timeline;
    if (target <= tl.time) return;
    if (tl.time < this.head || tl.applied < tl.length) {
      tl.advance(Math.min(target, this.head));
      tl.engine.take();
      if (target <= this.head) return;
    }
    this.record.live = true;
    this.runTo(tl, this.record, target);
    this.head = Math.max(this.head, tl.time);
  }
  // Seeking (no branch). Past the end of the log it simulates on.
  position(T) {
    const tl = this.timeline;
    T = Math.max(T, this.floor);
    this.schedule.changes = this.schedule.changes.filter(c => c.at >= T);
    if (T <= this.head) tl.seek(T);
    else {
      tl.seek(this.head);
      this.advanceTo(T);
    }
  }
  // Makes T the end of the log: what was logged after it goes.
  branch(T) {
    const tl = this.timeline;
    this.marks = this.marks.filter((m) => m.at <= T);
    if (T === this.head && tl.time === T && tl.applied === tl.length) return;
    const layers = new Map(this.entries.filter((e) => e.layers && e.enteredAt < T).map((e) => [e.index, e.layers]));
    const d = this.derive(
      tl.commands.filter((c) => c.at <= T),
      this.marks,
      T,
      { layers },
    );
    this.timeline = d.tl;
    this.record = d.record;
    this.record.live = true;
    this.head = T;
  }
  apply(command) {
    const tl = this.timeline,
      notes = tl.command(command);
    this.record.feed({ at: tl.time, command: tl.log.at(-1), notes }, tl.engine);
  }
  mark(m) {
    const full = { at: this.timeline.time, ...m };
    this.marks.push(full);
    this.record.mark(full);
  }
  // After a change at the playhead: what falls due now happens now.
  settle() {
    const tl = this.timeline;
    if (this.phase !== "stopped" && !this.finishing && tl.time === this.head && tl.next() === tl.time) this.advanceTo(tl.time + 1);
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
  loadLog(text) {
    const data = readLog(text, this);
    this.checkpoint();
    undo.adopt(this, data, true);
    const first = this.entries[0];
    this.position(first ? this.entryTime(first, 0) : this.floor);
  }
  checkpoint() {
    undo.checkpoint(this);
  }
  undo() {
    this.safely(() => undo.revert(this, this.undos, this.redos));
  }
  redo() {
    this.safely(() => undo.revert(this, this.redos, this.undos));
  }
  // Downloads re-simulate the log and mix every voice that sounded, with
  // the game-sync changes as they happened.
  async render({ Renderer, Context, rate } = {}) {
    const token = ++this.renderToken;
    this.busy = "Rendering the log…";
    try {
      const d = this.derive(this.timeline.commands, this.marks, this.head);
      const last = d.record.current(),
        finished = last && this.finished?.index === last.index ? last.voice : null;
      // Times count from where the log starts (a Library handoff's piece).
      const from = { n: 0, offset: -this.floor };
      const voices = d.record
        .sounded(this.head)
        .filter((v) => !v.silent && v.start >= this.floor && (!finished || v.id === finished || v.entryAt < this.finished.exitAt))
        .map((v) => shift(v.id === finished ? natural(v) : v, from));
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
    return this.record.shortlist(index, segmentId, this.sync);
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
    const name = this.eventNames.get(id);
    return name ? spaced(name) : "Game event";
  }
  segmentName(id) {
    const parent = this.nodes[id]?.parent?.[0],
      kids = (this.nodes[parent]?.children ?? []).filter((k) => this.segments.has(k));
    const i = kids.indexOf(id);
    return i >= 0 && kids.length > 1 ? "Part " + (i + 1) + " of " + kids.length : "Part 1";
  }
  trackName(target, segmentId) {
    return (this.label(target) || "Music") + " · " + this.segmentName(segmentId);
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
