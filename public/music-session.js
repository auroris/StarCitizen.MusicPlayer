// Music Logic sessions: the game's interactive music played by the emulator
// (music-engine.js) through an audio host, kept as a log the listener can
// seek, branch, save and download.
//
// The log is the timeline's command list (music-engine-timeline.js) plus
// the listener's picks: position in the log is simulation time. Entries,
// history lines and voice records are derived from the engine's
// notifications, so re-simulating the same log rebuilds the same view.
// Seeking moves the timeline; acting anywhere but at the end of the log
// truncates what follows. Predictions use the engine's preview. Hold, Finish
// and the stop on silence are transport behaviour: they decide which part of
// the simulation is played and when, and send nothing to the engine. Audio
// never changes the simulation: the host gets voice records per playback
// "epoch" (music-session-voices.js), and only a stall before anything sounds
// waits for it.
import { LEAD, MARGIN, RATE, fromMs, fromSeconds } from "./music-engine.js";
import { Catalog } from "./music-engine-catalog.js";
import { MusicTimeline } from "./music-engine-timeline.js";
import { MUSIC, SEGMENT, createPlaylist, eventEffects, playlistContains, resolve } from "./music-logic.js";
import {
  completeSync,
  conditions,
  groupName,
  impliedSync,
  initialSync,
  logicOnly,
  setupBundles,
  silenceAt,
  silenceNote,
  startEvents,
} from "./music-advisor.js";
import { list, parameterValue, syncControls } from "./wwise.js";
import { spaced } from "./library.js";
import { CONTINUE, FINISH, INVALID, Record } from "./music-session-record.js";
import { readLog, writeLog } from "./music-session-log.js";
import { fadeStart, natural, present, shift } from "./music-session-voices.js";
import { endAudition, startAudition, tickAudition } from "./music-session-audition.js";

const AHEAD = 2 * RATE, // lookahead for loading audio
  SEEDS = 8, // seeds tried for a Library handoff
  SEARCH = 20 * 60 * RATE, // how far each is simulated looking for the piece
  INTERVAL = 10 * RATE, // timeline snapshot spacing
  FINE = 1, // a held-back change is timed to the sample, so it lands on its point
  WARM = 12, // options whose first pieces are decoded ahead
  STARTUP = 2 * RATE, // how long the game's start-up logic is answered
  KEEPS = 16, // at most this many answers
  SHOWN = 3 * RATE, // how long the mark of a change just made stays
  UNDOS = 100, // changes that can be taken back
  LOG_SIZE = 400;
const TIMINGS = ["now", "beat", "bar", "last"];
const sec = (t) => t / RATE;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const clone = (s) => ({ groups: { ...s?.groups }, parameters: { ...s?.parameters } });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const empty = (d) => !Object.keys(d.groups).length && !Object.keys(d.parameters).length;
// The changes that turn `from` into `to` (null clears a value).
function diffSync(from, to) {
  const out = { groups: {}, parameters: {} };
  for (const key of ["groups", "parameters"])
    for (const id of new Set([...Object.keys(from[key]), ...Object.keys(to[key])]))
      if (from[key][id] !== to[key][id]) out[key][id] = to[key][id] ?? null;
  return out;
}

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
    this.mode = "auto";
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
  clear() {
    Object.assign(this, {
      timeline: null,
      record: null,
      marks: [],
      head: 0,
      seed: 0,
      handoff: null,
      floor: 0,
      epoch: null,
      ringing: [],
      loop: null,
      finishing: null,
      finished: null,
      armed: null,
      queued: null,
      applied: null,
      trial: null,
      pointed: null,
      due: [],
      parked: null,
      stalled: false,
      moved: false,
      p: 0,
      base: 0,
      told: null,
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
  // Hold and Finish are transport behaviour, so the mode is not logged.
  setDecisionMode(mode) {
    if (mode === "auto" || mode === "wait") this.mode = mode;
  }
  // When a change made under Game Inputs takes effect: "now", or held back
  // for the next beat or bar of the piece playing, or for its last decision
  // point. A transport setting, like the decision mode: it is not logged.
  setInputTiming(when) {
    if (TIMINGS.includes(when)) this.inputWhen = when;
  }
  // The inputs as they will stand once a change still held back is made.
  effective() {
    const s = this.sync;
    for (const key of ["groups", "parameters"])
      for (const [id, v] of Object.entries(this.queued?.diff[key] ?? {})) {
        if (v == null) delete s[key][id];
        else s[key][id] = v;
      }
    return s;
  }
  setCondition(group, value) {
    this.safely(() => {
      const base = this.effective(),
        next = clone(base);
      if (value) next.groups[group] = value;
      else delete next.groups[group];
      const changed = this.complete(next, [[group, value || undefined]]);
      if (same(changed, base)) return;
      if (value) this.chosen.groups[group] = value;
      else delete this.chosen.groups[group];
      if (!this.timeline) return void (this.setupState = changed);
      this.edit(diffSync(this.sync, changed), [group]);
    });
  }
  setParameter(id, value, gesture) {
    this.safely(() => {
      const base = this.effective(),
        next = clone(base);
      if (value == null) delete next.parameters[id];
      else next.parameters[id] = Number(value);
      // A switch driven by this parameter follows it again.
      const driven = (g) => this.settings.switchGroups?.[g]?.parameter === id;
      for (const g of Object.keys(next.groups)) if (driven(g)) delete next.groups[g];
      if (same(next, base)) return;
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
      command = { type: "setGameSync", ...diff };
    if (gesture == null || gesture !== this.lastGesture) this.checkpoint();
    this.lastGesture = gesture ?? null;
    ids = [...new Set([...(this.queued?.ids ?? []), ...ids])];
    this.armed = null;
    this.queued = null;
    // A start setting waiting to be kept gives way to a newer value.
    for (const d of this.due) for (const id of ids) delete d.command.groups?.[id];
    const lead = this.entries[index];
    this.branch(this.timeline.time);
    const e = this.entries[index],
      carry = !!e && this.selectedOf(e) === FINISH && !!this.planOf(command, this.timeline.time);
    if (carry && this.finishing) this.unfinish();
    const later = this.timing(command);
    if (later) this.queued = { diff, ids, gesture, at: later.at, heard: later.heard };
    else this.change(diff, ids, gesture);
    if (carry) this.mark({ entry: e.index, id: CONTINUE });
    // In a piece's lead-in the change comes before the piece has entered,
    // so the log, cut off there, no longer holds it: the log is run on to
    // its entry and the playhead put back.
    if (lead && !this.entries[index] && !this.queued) {
      const T = this.timeline.time;
      this.advanceTo(lead.enteredAt + 1);
      this.position(T);
    }
    this.settle();
  }
  change(diff, ids, gesture) {
    this.apply({ type: "setGameSync", ...diff, by: "input", input: ids, ...(gesture != null && { gesture }) });
    this.applied = { index: this.record.current()?.index ?? -1, at: this.timeline.time };
  }
  // When to make a change so it is heard at the point the listener's timing
  // names: { at, heard }, or null for now. A change that moves the music is
  // timed so its transition lands there (one whose rule waits longer anyway
  // is made now); one that only changes the mix is made on the point itself.
  timing(command) {
    const mode = this.inputWhen,
      tl = this.timeline,
      now = tl.time,
      lane = this.musicLane(),
      v = lane?.cur ? tl.engine.voices().find((x) => x.id === lane.cur) : null;
    if (mode === "now" || this.phase === "stopped" || this.finishing || v?.kind !== "segment") return null;
    const limit = Math.min(v.exitAt, v.stopAt);
    let point = limit;
    if (mode !== "last")
      point = Math.min(limit, this.catalog.gridPoint(v.segment, mode === "beat" ? "NextBeat" : "NextBar", v.entryAt, Math.max(now + MARGIN, v.entryAt)));
    if (point <= now) return null;
    const plan = this.planOf(command, now);
    if (!plan) return { at: point, heard: point };
    if (plan.boundary >= point) return null;
    const found = this.latest(command, point);
    return found ? { at: found.at, heard: found.boundary } : null;
  }
  // What the game does on its own, as a logged command at the playhead.
  inject(command) {
    this.safely(() => {
      if (!this.timeline) return;
      this.armed = null;
      this.branch(this.timeline.time);
      this.apply({ ...command, by: "game" });
      this.settle();
    });
  }

  // ── Transport ──────────────────────────────────────────────────────────
  libraryStart(segmentId, sync) {
    if (!this.segments.has(segmentId) || !this.nodes[segmentId] || this.catalog.silent(segmentId)) return null;
    const implied = impliedSync(segmentId, this.nodes, sync, this.settings);
    for (const [event, roots] of this.startRoots) {
      const root = roots.find((id) => !this.isLogic(id));
      if (!root) continue;
      for (const state of [sync, implied]) {
        const route = resolve(root, this.nodes, state, this.settings);
        if (route.target === segmentId || playlistContains(this.nodes[route.target], segmentId)) return { event, segmentId, ...route };
      }
    }
    return null;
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
  async begin(start) {
    endAudition(this);
    if (start) {
      this.reset();
      // Supersedes a start still activating (reset leaves setup alone).
      this.transportGen++;
      this.transitioning = false;
      this.startEvent = start.event;
      this.chosen = clone(start.sync);
      this.setupRoots();
      this.setupState = clone(start.sync);
      this.library = { segmentId: start.segmentId, sync: clone(start.sync) };
    }
    if (this.phase !== "setup" || !this.startEvent || this.transitioning) return;
    this.transitioning = true;
    const gen = ++this.transportGen;
    try {
      await this.host.activate();
      if (gen !== this.transportGen || this.phase !== "setup") return;
      this.active = true;
      this.safely(() => this.open(Math.floor(this.random() * 4294967296) >>> 0));
    } finally {
      if (gen === this.transportGen) this.transitioning = false;
    }
  }
  // The start event, then the setup values in the same batch so they win
  // over its immediate actions; its delayed actions are the game's.
  startCommands() {
    const sync = this.library ? impliedSync(this.library.segmentId, this.nodes, this.library.sync, this.settings) : this.setupState;
    return [
      { type: "postEvent", event: this.startEvent, by: "start" },
      { type: "setGameSync", groups: { ...sync.groups }, parameters: { ...sync.parameters }, by: "start" },
    ];
  }
  // The game's start-up logic (the start event's delayed actions, the logic
  // controllers' opening cues) puts the music where a game begins, which
  // would undo the values the listener set for the start. Those describe the
  // situation to play, so they are set again. Found by running the start
  // without audio: { keeps: [{ at, command }], hidden }.
  //   Usually each value is set again the moment start-up changes it, before
  //   the music has moved (hidden: null). Where start-up moves the music
  //   sooner than that, it is left to finish, the values are set again once,
  //   and playback begins where they are first heard: `hidden` is the time
  //   before which nothing is played.
  startup(seed, commands) {
    const sync = commands[1].groups,
      mine = this.library ? sync : this.chosen.groups,
      want = Object.entries(sync).filter(([g, v]) => v != null && Object.hasOwn(mine, g)),
      plain = { keeps: [], hidden: null };
    if (!want.length) return plain;
    const late = Math.max(0, ...eventEffects(this.startEvent, this.nodes).map((e) => e.delayMs || 0)),
      until = Math.max(STARTUP, fromMs(late) + STARTUP / 4),
      onMusic = (kind) => (n) => n.kind === kind && n.root === this.musicRoot;
    const run = () => {
      const tl = new MusicTimeline({ catalog: this.catalog, seed });
      for (const c of commands) tl.command(c);
      return tl;
    };
    const undone = (tl) => {
      const now = tl.engine.gameSync().groups,
        groups = want.filter(([g, v]) => now[g] !== v);
      return groups.length ? { type: "setGameSync", groups: Object.fromEntries(groups), by: "keep" } : null;
    };
    let tl = run(),
      moved = false;
    const keeps = [],
      saw = (notes) => (moved ||= notes.some(onMusic("transitionCommitted")));
    for (let t; !moved && (t = tl.next()) != null && t <= until; ) {
      saw(tl.step().notes);
      const command = undone(tl);
      if (!command) continue;
      if (keeps.length >= KEEPS) moved = true;
      else {
        saw(tl.command(command));
        keeps.push({ at: tl.time, command });
      }
    }
    if (!moved) return { keeps, hidden: null };
    tl = run();
    tl.advance(until);
    const command = undone(tl);
    if (!command) return plain;
    const heard = tl.command(command).some(onMusic("transitionPlanned"));
    return { keeps: [{ at: until, command }], hidden: heard ? until : null };
  }
  // Where a start is first heard: the chosen piece of a Library handoff, or
  // the first piece after a hidden start-up. { at, entered, first } or null.
  arrival(seed, commands, plan, target = null) {
    const entering = (n) => n.kind === "pieceEntered" && n.root === this.musicRoot && n.voiceKind === "segment",
      hit = (n) => entering(n) && (target == null || n.segment === target) && (plan.hidden == null || n.at >= plan.hidden);
    const tl = new MusicTimeline({
      catalog: this.catalog,
      seed,
      commands: [...commands.map((c) => ({ ...c, at: 0 })), ...plan.keeps.map((d) => ({ ...d.command, at: d.at }))],
    });
    const p = tl.preview([], { until: (plan.hidden ?? 0) + SEARCH, stop: hit }),
      n = p.notes.find(hit);
    if (!n) return null;
    return { at: p.voices.find((x) => x.id === n.voice).start, entered: n.at, first: !p.notes.some((x) => entering(x) && x !== n) };
  }
  // Advances to T, making the changes that fall due on the way.
  reach(T) {
    for (let d; (d = this.due[0]) && d.at <= T; ) {
      this.advanceTo(d.at);
      this.fire(d);
    }
    this.advanceTo(T);
  }
  fire(d) {
    if (d === this.armed) {
      this.armed = null;
      if (!this.entries[d.index]) return;
      this.branch(this.timeline.time);
      return this.choice(d.index, d.id);
    }
    if (d === this.queued) {
      this.queued = null;
      this.branch(this.timeline.time);
      return this.change(d.diff, d.ids, d.gesture);
    }
    this.due = this.due.filter((x) => x !== d);
    if (!Object.keys(d.command.groups ?? {}).length) return;
    this.branch(this.timeline.time);
    this.apply(d.command);
  }
  // The next change the session itself has to make as time passes.
  dueNext() {
    // A held-back pick belongs to its piece; it goes when the piece has.
    if (this.armed && this.record.current()?.index !== this.armed.index) this.armed = null;
    return [this.armed, this.queued, this.due[0]].filter(Boolean).sort((a, b) => a.at - b.at)[0] ?? null;
  }
  open(seed) {
    const commands = this.startCommands(),
      found = this.library ? this.search(seed, commands) : null,
      plan = found?.plan ?? this.startup(seed, commands),
      at = found ? (found.missed ? null : found) : plan.hidden != null ? this.arrival(seed, commands, plan) : null;
    this.clear();
    this.undos = [];
    this.redos = [];
    this.due = plan.keeps;
    this.seed = found?.seed ?? seed;
    this.handoff = at ? { at: at.at, entered: at.entered } : null;
    this.floor = this.handoff?.at ?? 0;
    this.timeline = new MusicTimeline({ catalog: this.catalog, seed: this.seed, interval: INTERVAL });
    this.record = this.newRecord({ live: true });
    this.phase = "playing";
    this.base = this.clock();
    this.host.setBase(this.base);
    this.note("event", "Started: " + this.eventLabel(this.startEvent));
    if (found?.missed) this.note("segment", "The chosen piece did not come up; playing from the top");
    for (const c of commands) this.apply(c);
    if (this.handoff) this.reach(this.handoff.at);
    this.epoch = this.newEpoch(this.handoff ? MARGIN : 0);
    // What falls due at the start happens before the first voices are looked
    // at; a handoff's piece is an entry from the first moment, though its
    // pre-entry is still to be heard.
    if (this.handoff) this.reach(this.handoff.entered + 1);
    else if (this.timeline.next() === this.timeline.time) this.advanceTo(this.timeline.time + 1);
    this.stalled = true;
    this.tick();
  }
  // A Library handoff starts where the chosen piece comes up: each seed is
  // simulated without audio and the soonest wins.
  search(seed0, commands) {
    let best = null;
    for (let k = 0; k < SEEDS; k++) {
      const seed = (seed0 + k) >>> 0,
        plan = this.startup(seed, commands),
        a = this.arrival(seed, commands, plan, this.library.segmentId);
      if (!a) continue;
      if (!best || a.at < best.at) best = { seed, plan, at: a.at, entered: a.entered };
      if (a.first) break;
    }
    if (best) return best;
    // From the top: start-up is heard, so nothing of it may be hidden.
    const plan = this.startup(seed0, commands);
    return { seed: seed0, missed: true, plan: plan.hidden == null ? plan : { keeps: [], hidden: null } };
  }
  async playPause() {
    // Play during an audition goes back to the log.
    if (this.trial) {
      const resumes = this.trial.resume;
      endAudition(this);
      if (resumes) return;
    }
    if (this.phase === "setup") return this.begin();
    if (this.phase === "playing") return this.pause();
    if (this.transitioning) return;
    const from = this.phase;
    this.transitioning = true;
    const gen = ++this.transportGen;
    try {
      if (from === "paused" && this.active) await this.host.resume();
      else await this.host.activate();
      this.active = true;
      if (gen !== this.transportGen || this.phase !== from) return;
      this.safely(() => {
        if (from === "stopped") {
          const at = this.parked ?? { index: Math.max(0, this.at().index), seconds: 0 },
            e = this.entries[at.index];
          this.leave();
          if (e) this.position(this.entryTime(e, at.seconds));
          this.parked = null;
          this.moved = true;
        }
        if (this.moved) {
          this.host.halt();
          this.epoch = this.newEpoch();
          this.stalled = true;
          this.moved = false;
        }
        this.phase = "playing";
        this.tick();
      });
    } finally {
      if (gen === this.transportGen) this.transitioning = false;
    }
  }
  async pause() {
    if (this.trial) this.trial.resume = false;
    endAudition(this);
    if (this.phase !== "playing" && !this.transitioning) return;
    const gen = ++this.transportGen;
    this.transitioning = true;
    if (this.phase === "playing") this.phase = "paused";
    try {
      await this.host.suspend();
    } finally {
      if (gen === this.transportGen) this.transitioning = false;
    }
  }
  stop() {
    endAudition(this);
    if (this.phase === "setup") return;
    this.transportGen++;
    this.transitioning = false;
    const at = this.parked ?? this.at(),
      index = Math.max(0, at.index);
    this.leave();
    Promise.resolve(this.host.resume?.()).catch(() => {});
    this.phase = "stopped";
    this.parked = { index, seconds: 0 };
    const e = this.entries[index];
    if (e) this.safely(() => this.position(this.entryTime(e, 0)));
  }
  // Clears the log back to the situation the listener set.
  reset() {
    endAudition(this);
    if (this.phase === "setup") return;
    this.checkpoint();
    this.transportGen++;
    this.transitioning = false;
    this.host.halt();
    Promise.resolve(this.host.resume?.()).catch(() => {});
    this.clear();
    this.library = null;
    this.phase = "setup";
    this.setupState = this.setupSync();
  }
  // Whatever was sounding is dropped: a seek, a stop, a branch elsewhere.
  leave() {
    this.host.halt();
    Object.assign(this, { ringing: [], loop: null, finishing: null, finished: null, armed: null, queued: null, applied: null, told: null });
  }
  seek(index, seconds = 0) {
    endAudition(this);
    const e = this.entries[index];
    if (!e || this.phase === "setup") return;
    seconds = clamp(Number(seconds) || 0, 0, e.duration);
    this.safely(() => {
      this.leave();
      this.position(this.entryTime(e, seconds));
      if (this.phase === "playing") {
        this.epoch = this.newEpoch();
        this.stalled = true;
        this.tick();
      } else {
        this.moved = true;
        if (this.phase === "stopped") this.parked = { index, seconds };
      }
    });
  }
  seekLog(seconds) {
    const spans = this.spans();
    if (!spans.length) return;
    const t = spans[0].start + Math.max(0, Number(seconds) || 0);
    let index = 0;
    while (index + 1 < spans.length && t >= spans[index + 1].start) index++;
    this.seek(index, t - spans[index].zero);
  }
  entryTime(e, seconds) {
    return Math.max(this.floor, e.origin + fromSeconds(seconds));
  }
  forget() {
    this.host.forget();
  }

  // ── Picks ──────────────────────────────────────────────────────────────
  // when "last": the change is held back so the piece plays up to the last
  // point from which it can still be heard before the piece ends.
  choose(index, id, when = "soon") {
    this.safely(() => this.pick(index, id, when));
  }
  pick(index, id, when = "soon", again = false) {
    endAudition(this);
    const e = this.entries[index];
    if (!e || !e.options.some((o) => o.id === id)) return;
    const current = this.phase === "setup" ? -1 : this.at().index;
    if (!again) this.checkpoint();
    if (when === "last" && e.choices.has(id) && index === current && this.phase !== "stopped" && !this.finishing)
      return this.arm(index, id) ? undefined : this.pick(index, id, "soon", true);
    if (e.picked && e.pick === id && !this.armed) return;
    this.armed = null;
    this.queued = null;
    if (this.phase === "stopped" && this.finished?.index === index && index === current) return this.resume(e, id);
    if (this.finishing?.index === index && id !== FINISH) this.unfinish();
    // The entry must exist where the pick is logged.
    const T = Math.max(index === current ? this.timeline.time : this.entryTime(e, 0), e.enteredAt + 1),
      move = T !== this.timeline.time;
    if (move) this.leave();
    this.branch(T);
    this.choice(index, id);
    if (!move) return this.settle();
    if (this.phase === "playing") {
      this.epoch = this.newEpoch();
      this.stalled = true;
      this.tick();
    } else {
      this.moved = true;
      if (this.phase === "stopped") this.parked = { index, seconds: 0 };
    }
  }
  // An option is a plain game-input change at the playhead; every pick is
  // also a session mark for the view.
  choice(index, id, resume = false) {
    const c = this.entries[index].choices.get(id);
    if (c) {
      this.apply({ type: "setGameSync", groups: Object.fromEntries(c.changes), by: "pick", entry: index, option: id });
      this.applied = { index, at: this.timeline.time };
    }
    this.mark({ entry: index, id, ...(resume && { resume: true }) });
  }
  // After a finish: Continue goes on from the piece's exit cue, another
  // option applies its inputs there, Finish plays the piece again.
  resume(e, id) {
    if (id === FINISH) {
      this.finished = null;
      this.parked = { index: e.index, seconds: 0 };
      return this.playPause();
    }
    const f = this.finished;
    this.finished = null;
    if (this.timeline.time < f.exitAt) this.position(f.exitAt);
    this.branch(this.timeline.time);
    this.choice(e.index, id, true);
    this.phase = "playing";
    this.parked = null;
    this.epoch = this.newEpoch(MARGIN, { skip: new Set([f.voice]) });
    this.stalled = true;
    this.note("choice", "Continuing after " + e.name);
    this.tick();
  }
  // Holds a pick back. False when waiting would gain nothing: the change
  // leads nowhere new, or even now it is too late for this piece.
  arm(index, id) {
    if (this.armed?.index === index && this.armed.id === id) return true;
    this.armed = null;
    this.queued = null;
    this.branch(this.timeline.time);
    const e = this.entries[index],
      v = this.timeline.engine.voices().find((x) => x.id === e?.voice),
      found = v && this.latest(this.pickCommand(e, id), Math.min(v.exitAt, v.stopAt));
    if (!found) return false;
    this.loop = null;
    this.armed = { index, id, at: found.at, boundary: found.boundary };
    if (this.phase === "playing") this.feedHost((this.p = this.playback()));
    return true;
  }
  pickCommand(e, id) {
    return { type: "setGameSync", groups: Object.fromEntries(e.choices.get(id).changes) };
  }
  // The transition a change made at t would plan on the music lane (where
  // it is heard: `boundary`), or null when it plans none.
  planOf(command, t) {
    return (
      this.timeline
        .preview([{ ...command, at: t }], { until: t + 1 })
        .notes.findLast((x) => x.kind === "transitionPlanned" && x.root === this.musicRoot && x.at === t) ?? null
    );
  }
  // The last moment a change can be made and still be heard by `limit`,
  // with the transition it then plans; null when now is already too late.
  lastPlan(command, limit) {
    const ok = (t) => {
      const p = this.planOf(command, t);
      return p && p.boundary <= limit ? p : null;
    };
    let lo = this.timeline.time,
      hi = limit,
      plan = ok(lo);
    if (!plan) return null;
    const top = hi > lo ? ok(hi) : null;
    if (top) return { at: hi, plan: top };
    while (hi - lo > FINE) {
      const mid = Math.floor((lo + hi) / 2),
        p = ok(mid);
      if (p) [lo, plan] = [mid, p];
      else hi = mid;
    }
    return { at: lo, plan };
  }
  // When to make a change so it is heard at the last point before `limit`:
  // within the stretch that lands there, as near the transition's commit
  // point as it gets, so its audio has its usual time to load. Null when
  // waiting gains nothing.
  latest(command, limit) {
    const last = this.lastPlan(command, limit),
      now = this.timeline.time;
    if (!last) return null;
    const B = last.plan.boundary;
    let a = now,
      b = last.at;
    if (this.planOf(command, a)?.boundary === B) b = a;
    while (b - a > FINE) {
      const mid = Math.floor((a + b) / 2);
      if (this.planOf(command, mid)?.boundary >= B) b = mid;
      else a = mid;
    }
    const at = Math.max(b, Math.min(last.at, last.plan.commitAt));
    return at > now ? { at, boundary: B } : null;
  }
  // The view points at an option before picking it: { index, id, when }.
  point(p) {
    this.pointed = p ?? null;
  }
  // Where on its piece's bar a change takes effect: one already planned, a
  // pick held back, the option pointed at. Seconds into the entry.
  landings(e, current) {
    if (!current || !this.timeline || this.finished) return [];
    const tl = this.timeline,
      out = [],
      add = (kind, t) => t != null && t >= e.origin && sec(t - e.origin) <= e.duration && out.push({ kind, at: sec(t - e.origin) });
    add("planned", e.leaveAt ?? this.musicLane()?.pending?.boundary);
    if (this.armed?.index === e.index) add("held", this.armed.boundary);
    if (this.queued) add("held", this.queued.heard);
    if (this.applied?.index === e.index && tl.time - this.applied.at < SHOWN) add("applied", this.applied.at);
    const p = this.pointed;
    if (p && p.index === e.index && e.choices.has(p.id) && !this.finishing) {
      const key = JSON.stringify([e.id, p.id, p.when, tl.length, Math.floor(tl.time / (RATE / 4))]);
      if (this.memo.pointed?.key !== key) {
        const command = this.pickCommand(e, p.id),
          v = tl.engine.voices().find((x) => x.id === e.voice);
        let at = null;
        if (p.when === "last" && v) at = this.lastPlan(command, Math.min(v.exitAt, v.stopAt))?.plan.boundary ?? null;
        this.memo.pointed = { key, at: at ?? this.planOf(command, tl.time)?.boundary };
      }
      add("pointed", this.memo.pointed.at);
    }
    return out;
  }
  selectedOf(e) {
    if (this.armed?.index === e.index) return this.armed.id;
    return e.picked ? e.pick : this.defaultOf(e);
  }
  // Left alone the music continues, doing whatever the music system would
  // (a piece its playlist repeats goes round again); Finish is only picked.
  defaultOf() {
    return this.mode === "auto" ? CONTINUE : null;
  }
  hasFinish(e) {
    return e.options.some((o) => o.id === FINISH);
  }

  // ── The log ────────────────────────────────────────────────────────────
  newRecord(options = {}) {
    return new Record(this, { floor: this.handoff?.entered ?? 0, ...options });
  }
  // Re-simulates a log from its start.
  derive(commands, marks, upTo, { seed = this.seed, floor = this.handoff?.entered ?? 0, layers } = {}) {
    const tl = new MusicTimeline({ catalog: this.catalog, seed, commands, interval: INTERVAL });
    const record = new Record(this, { floor, layers });
    this.runTo(tl, record, upTo);
    for (const m of marks) if (m.at <= upTo) record.mark(m);
    return { tl, record };
  }
  // Steps a timeline to `to`, feeding the record: logged commands at or
  // before it, events before it.
  runTo(tl, record, to) {
    const music = this.musicRoot;
    for (;;) {
      const t = tl.next();
      if (t == null) break;
      const command = tl.log[tl.applied]?.at === t;
      if (command ? t > to : t >= to) break;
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
    if (this.phase === "playing") this.feedHost((this.p = this.playback()));
  }
  saveLog() {
    if (!this.timeline) throw Error("There is no log to save.");
    return writeLog(this);
  }
  loadLog(text) {
    const data = readLog(text, this);
    this.checkpoint();
    this.adopt(data);
    const first = this.entries[0];
    this.position(first ? this.entryTime(first, 0) : this.floor);
  }
  // ── Undo ───────────────────────────────────────────────────────────────
  // Whatever changes the log's course (a pick, a game input, a reset, a
  // loaded log) can be taken back: the log as it stood is kept with where
  // the playhead was, and undo returns to both.
  state() {
    return { log: writeLog(this), key: JSON.stringify([this.timeline.log, this.marks]), at: this.timeline.time };
  }
  checkpoint() {
    if (!this.timeline) return;
    this.undos.push(this.state());
    if (this.undos.length > UNDOS) this.undos.shift();
    this.redos = [];
  }
  undo() {
    this.safely(() => this.revert(this.undos, this.redos));
  }
  redo() {
    this.safely(() => this.revert(this.redos, this.undos));
  }
  revert(from, to) {
    endAudition(this);
    const now = this.timeline ? this.state() : null,
      // Nothing held back and the same log: that step changed nothing.
      idle = (s) => now && s.key === now.key && !this.armed && !this.queued;
    let s = from.pop();
    while (s && idle(s)) s = from.pop();
    if (!s) return;
    if (now) to.push(now);
    const playing = this.phase === "playing",
      mode = this.mode;
    this.adopt(readLog(s.log, this));
    this.mode = mode;
    this.position(s.at);
    if (!playing) return;
    this.phase = "playing";
    this.epoch = this.newEpoch();
    this.stalled = true;
    this.moved = false;
    this.tick();
  }
  // Takes on a saved log, re-simulated, paused; the caller places the playhead.
  adopt(data) {
    endAudition(this);
    const before = this.startEvent;
    this.startEvent = data.startEvent;
    this.setupRoots();
    let d;
    try {
      const layers = new Map(data.layers.map(([i, total, audible]) => [i, { total, audible }]));
      d = this.derive(data.commands, data.marks, data.head, { seed: data.seed, floor: data.handoff?.entered ?? 0, layers });
    } catch (cause) {
      this.startEvent = before;
      this.setupRoots();
      throw Error(INVALID, { cause });
    }
    this.transportGen++;
    this.transitioning = false;
    this.host.halt();
    this.clear();
    Object.assign(this, {
      seed: data.seed,
      handoff: data.handoff,
      floor: data.handoff?.at ?? 0,
      chosen: clone(data.chosen),
      mode: data.mode,
      marks: structuredClone(data.marks),
      head: data.head,
      timeline: d.tl,
      record: d.record,
      library: null,
      phase: "paused",
      moved: true,
    });
    this.record.live = true;
    this.base = this.clock();
    this.host.setBase(this.base);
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
        .filter((v) => !v.silent && v.start >= this.floor)
        .map((v) => shift(v.id === finished ? natural(v) : v, from));
      const changes = d.record.syncChanges;
      const initial = changes.findLast((c) => c.at <= this.floor)?.sync ?? { groups: {}, parameters: {} };
      return await this.host.render({
        voices,
        syncChanges: changes.filter((c) => c.at > this.floor).map((c) => ({ ...c, at: c.at - this.floor })),
        initialSync: initial,
        Context,
        Renderer,
        rate,
      });
    } finally {
      if (token === this.renderToken) this.busy = null;
    }
  }

  // ── The clock ──────────────────────────────────────────────────────────
  playback(now = this.clock()) {
    return Math.round((now - this.base) * RATE);
  }
  // A new mapping of timeline time onto playback, `lead` from now.
  newEpoch(lead = MARGIN, extra = {}) {
    const t = this.timeline.time;
    return { n: ++this.epochs, from: t, offset: this.playback() + lead - t, lead, ...extra };
  }
  tick(now = this.clock()) {
    if (this.trial) return void this.safely(() => tickAudition(this, now));
    if (this.phase !== "playing" || !this.timeline) return;
    this.safely(() => {
      const p = (this.p = this.playback(now));
      if (this.stalled) {
        // Nothing sounds yet: simulation time waits for the first audio.
        this.epoch.offset = p + this.epoch.lead - this.epoch.from;
        if (!this.firstReady()) return;
        this.stalled = false;
      }
      this.run(p);
      if (this.phase === "playing") this.feedHost(p);
    });
  }
  run(p) {
    for (let k = 0; k < 16 && this.phase === "playing"; k++) {
      const tl = this.timeline; // a branch replaces it
      let target = p - this.epoch.offset;
      if (target <= tl.time && tl.next() === tl.time) target = tl.time + 1;
      // A change the session has to make itself (a pick or an input held
      // back, a start setting kept) comes first where it falls inside the
      // piece a loop or a finish is playing out.
      const due = this.dueNext(),
        inside = this.loop ?? this.finishing;
      if (due && inside && target >= due.at && due.at < inside.exitAt) {
        this.advanceTo(due.at);
        this.fire(due);
        continue;
      }
      if (this.loop) {
        if (target < this.loop.exitAt) return this.advanceTo(target);
        this.advanceTo(this.loop.exitAt);
        this.jump();
        continue;
      }
      if (this.finishing) {
        this.advanceTo(Math.min(target, this.finishing.exitAt));
        if (p >= this.finishing.endAt + this.epoch.offset) this.stopFinished();
        return;
      }
      const plan = this.plan();
      if (due && target >= due.at && !(plan && plan.prep < due.at)) {
        this.advanceTo(due.at);
        this.fire(due);
        continue;
      }
      if (plan && tl.time >= plan.prep && tl.time < plan.exitAt) {
        this.prepare(plan);
        continue;
      }
      if (plan && tl.time < plan.prep && target >= plan.prep) {
        this.advanceTo(plan.prep);
        continue;
      }
      this.advanceTo(target);
      const next = this.plan();
      if (next && tl.time >= next.prep && tl.time < next.exitAt) continue;
      return this.idle(p);
    }
  }
  // Whether the piece playing ends the music here (Finish) or comes round
  // again (Hold), decided a second before its exit cue.
  plan() {
    const tl = this.timeline,
      lane = this.musicLane();
    if (!lane?.cur || lane.pending) return null;
    const voices = tl.engine.voices(),
      v = voices.find((x) => x.id === lane.cur),
      e = v && this.record.owner(v.id);
    if (!e || v.kind !== "segment" || e.voice !== v.id) return null;
    const sel = this.selectedOf(e),
      kind = sel === FINISH && this.hasFinish(e) ? "finish" : sel == null && this.mode === "wait" && v.exitAt > v.entryAt ? "hold" : null;
    if (!kind) return null;
    // Decided before anything that would follow is committed.
    const follow = voices.filter((x) => x.id !== v.id && !x.silent && x.entryAt >= v.exitAt).map((x) => x.start);
    const prep = Math.min(v.exitAt, ...follow) - LEAD;
    return { kind, entry: e, voice: v.id, entryAt: v.entryAt, exitAt: v.exitAt, endAt: v.endAt, prep };
  }
  prepare(plan) {
    const { voice, entryAt, exitAt, endAt, entry } = plan;
    if (plan.kind === "finish") return void (this.finishing = { voice, exitAt, endAt, index: entry.index });
    // The piece's entry cue lands on its exit cue: the next epoch is laid
    // out now so the host can schedule it.
    this.loop = {
      voice,
      entryAt,
      exitAt,
      voices: this.timeline.stateAt(entryAt).voices(),
      epoch: { n: ++this.epochs, from: entryAt, offset: this.epoch.offset + exitAt - entryAt, lead: 0, only: new Set([voice]) },
    };
  }
  // Hold: back to the entry cue. Inputs the listener changed during the
  // piece are applied again at the loop start, so a loop never undoes them.
  jump() {
    const L = this.loop;
    this.loop = null;
    const plan = this.plan();
    if (plan?.kind !== "hold" || plan.voice !== L.voice) return;
    this.ringing.push(...present(this.timeline.engine.voices(), this.epoch, { cut: L, floor: this.floor }));
    const inputs = this.timeline.log.filter((c) => c.by === "input" && c.at > L.entryAt && c.at <= L.exitAt);
    if (inputs.length) {
      const want = { groups: {}, parameters: {} };
      for (const c of inputs) {
        Object.assign(want.groups, c.groups);
        Object.assign(want.parameters, c.parameters);
      }
      this.branch(L.entryAt);
      const now = this.timeline.engine.gameSync(),
        diff = { groups: {}, parameters: {} };
      for (const key of ["groups", "parameters"])
        for (const [id, value] of Object.entries(want[key])) if ((now[key][id] ?? null) !== value) diff[key][id] = value;
      if (!empty(diff)) this.apply({ type: "setGameSync", ...diff, by: "input" });
    } else this.timeline.seek(L.entryAt);
    this.epoch = L.epoch;
  }
  unfinish() {
    const f = this.finishing;
    this.finishing = null;
    if (this.timeline.time < f.exitAt) return;
    const old = present(this.timeline.engine.voices(), this.epoch, { cut: f, floor: this.floor });
    this.ringing.push(...old);
    this.epoch = this.newEpoch(MARGIN, { skip: new Set(old.map((r) => r.id.slice(r.id.indexOf(":") + 1))) });
  }
  stopFinished() {
    const f = this.finishing;
    this.finishing = null;
    this.finished = f;
    this.host.halt();
    this.ringing = [];
    this.phase = "stopped";
    this.parked = { index: f.index, seconds: 0, shown: this.entries[f.index]?.duration ?? 0 };
    this.note("event", "Finished");
  }
  // The music lane has nothing more to play and the game nothing more to do.
  idle(p) {
    const tl = this.timeline,
      lane = this.musicLane();
    if ((lane && !lane.idle) || tl.next() != null) return;
    if (this.voicesNow().some((r) => r.stopAt > p)) return;
    this.leave();
    this.phase = "stopped";
    const i = Math.max(0, this.entries.length - 1),
      e = this.entries[i];
    this.parked = { index: i, seconds: 0, shown: e?.endPos ?? e?.duration ?? 0 };
    this.note("event", "Nothing more to play");
  }
  voicesNow() {
    const tl = this.timeline,
      cut = this.finishing ?? this.loop;
    const out = [...this.ringing, ...present(tl.engine.voices(), this.epoch, { cut, floor: this.floor })];
    if (this.loop) out.push(...present(this.loop.voices, this.loop.epoch, { floor: this.floor }));
    return out;
  }
  firstReady() {
    const t = this.timeline.time + this.epoch.offset,
      first = this.voicesNow().filter((r) => r.start < t + LEAD + MARGIN && r.stopAt > t);
    if (!first.length) return true;
    this.host.want(first);
    return first.every((r) => this.host.ready(r));
  }
  feedHost(p) {
    this.ringing = this.ringing.filter((r) => r.stopAt > p);
    this.host.sync(this.voicesNow(), p);
    const sync = this.timeline.engine.gameSync(),
      key = JSON.stringify(sync);
    if (key !== this.told) {
      const immediate = this.told == null;
      this.told = key;
      this.host.gameSync(sync, { immediate });
    }
    this.lookahead();
    this.prewarm();
  }
  // Loading starts early: everything but new listener input is predictable.
  lookahead() {
    const tl = this.timeline,
      cut = this.finishing ?? this.loop,
      until = cut ? cut.exitAt : tl.time + AHEAD,
      ahead = until > tl.time ? tl.preview(this.heldBack(until), { until }).voices : [];
    const want = present(ahead, this.epoch, { cut, floor: this.floor });
    if (this.loop) want.push(...present(this.loop.voices, this.loop.epoch, { floor: this.floor }));
    this.host.want(want);
  }
  // The changes the session will make itself (a pick or an input held
  // back), as commands a preview can run.
  heldBack(until = Infinity) {
    const a = this.armed,
      q = this.queued,
      e = a && this.entries[a.index];
    return [
      ...(e && a.at < until ? [{ ...this.pickCommand(e, a.id), at: a.at }] : []),
      ...(q && q.at < until ? [{ type: "setGameSync", ...q.diff, at: q.at }] : []),
    ];
  }
  // The first pieces each option on offer would start, in the order shown.
  prewarm() {
    const tl = this.timeline,
      e = this.entries[this.at().index];
    if (!e) return;
    const held = this.armed?.index === e.index ? this.armed.id : null,
      key = JSON.stringify([e.id, tl.length, held, tl.engine.gameSync()]);
    if (key === this.memo.prewarm) return;
    this.memo.prewarm = key;
    const items = [],
      seen = new Set();
    // A pick held back first, then the best-ranked few: every way on is listed.
    const likely = [...new Set([held, ...e.shortlist.map((c) => c.id)])].filter(Boolean).slice(0, WARM);
    for (const id of likely) {
      const c = e.choices.get(id);
      if (!c) continue;
      const p = tl.engine.preview([{ type: "setGameSync", groups: Object.fromEntries(c.changes) }], { until: tl.time + 1 });
      const plan = p.notes.find((n) => n.kind === "transitionPlanned" && n.root === this.musicRoot);
      for (const id of plan?.voices ?? []) {
        const v = p.voices.find((x) => x.id === id);
        const k = v && JSON.stringify([v.segment, v.takes]);
        if (!v || v.silent || seen.has(k)) continue;
        seen.add(k);
        items.push({ segment: v.segment, takes: v.takes });
      }
    }
    this.host.prewarm(items);
  }
  musicLane(engine = this.timeline?.engine) {
    return engine?.lanes().find((l) => l.root === this.musicRoot) ?? null;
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

  // ── What the view shows ────────────────────────────────────────────────
  get sync() {
    return this.timeline ? this.timeline.engine.gameSync() : clone(this.setupState);
  }
  get entries() {
    return this.record?.entries ?? [];
  }
  get index() {
    return this.at().index;
  }
  get stats() {
    return this.timeline?.engine.stats() ?? {};
  }
  get now() {
    return this.clock();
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
    if (this.phase === "stopped" && this.parked)
      return { index: this.parked.index, seconds: this.parked.shown ?? this.parked.seconds };
    const es = this.entries,
      t = this.displayTime();
    if (!es.length) return { index: -1, seconds: 0 };
    let i = 0;
    while (i + 1 < es.length && Math.min(es[i + 1].origin, es[i + 1].enteredAt) <= t) i++;
    return { index: i, seconds: this.record.secondsAt(es[i], t) };
  }
  shortlist(index, segmentId) {
    return this.record.shortlist(index, segmentId, this.sync);
  }
  layersOf(voiceId) {
    return this.epoch ? this.host.layers(this.epoch.n + ":" + voiceId) : null;
  }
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
  // The name of what plays after the current entry, from the log where it
  // goes on, else from a preview.
  nextTrackName(e) {
    // Paused or stopped, a pick still shows where the music would go.
    if (!e || !this.timeline || this.finishing || this.finished) return null;
    const sel = this.selectedOf(e);
    if (sel === FINISH && this.hasFinish(e)) return null;
    const lane = this.musicLane();
    if (this.loop || (sel == null && this.mode === "wait" && !lane?.pending)) return e.name;
    const next = this.entries[e.index + 1];
    if (next) return next.name;
    const tl = this.timeline,
      key = JSON.stringify([e.id, tl.time, tl.length, this.marks.length, this.armed, this.queued?.at, this.queued?.diff]);
    if (this.memo.next?.key !== key) {
      const v = this.record.voice(e.voice),
        until = Math.max(tl.time, v?.endAt ?? tl.time) + 30 * RATE,
        entering = (n) => n.kind === "pieceEntered" && n.root === this.musicRoot && n.voiceKind === "segment" && n.voice !== e.voice;
      const n = tl.preview(this.heldBack(until), { until, stop: entering }).notes.find(entering);
      this.memo.next = { key, name: n ? this.trackName(n.target, n.segment) : null };
    }
    return this.memo.next.name;
  }
  // The log as one stretch of time: where each entry takes over from the
  // one before, and where the last one ends. `zero` is each piece's origin.
  spans() {
    const es = this.entries;
    if (!es.length) return [];
    const z = es[0].origin;
    const spans = es.map((e, i) => ({
      zero: sec(e.origin - z),
      start: i ? sec(e.enteredAt - z) : sec(Math.max(this.floor, this.record.voice(e.voice)?.start ?? e.origin) - z),
    }));
    for (let i = 1; i < spans.length; i++) spans[i].start = Math.max(spans[i].start, spans[i - 1].start);
    const last = es.at(-1);
    spans.at(-1).end =
      spans.at(-1).zero + (last.endPos ?? (this.selectedOf(last) === FINISH || last.exit <= 0 ? last.duration : last.exit));
    return spans;
  }
  overview() {
    const spans = this.spans();
    if (!spans.length) return { position: 0, duration: 0, marks: [] };
    const from = spans[0].start,
      at = this.at(),
      here = spans[clamp(at.index, 0, spans.length - 1)];
    const duration = Math.max(0, spans.at(-1).end - from);
    return {
      position: clamp(here.zero + at.seconds - from, 0, duration),
      duration,
      marks: spans.slice(1).map((s) => s.start - from),
    };
  }
  // Each entry's voices on the log's timeline, in seconds from the first
  // entry's origin.
  records() {
    const es = this.entries;
    if (!es.length) return [];
    const z = es[0].origin;
    return es.map((e, index) => ({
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
  // What the Library needs to open an entry's piece as it was heard here:
  // the piece and the game state last in force during it.
  libraryPiece(index) {
    const e = this.entries[index];
    if (!e || !this.inLibrary(e.segmentId)) return null;
    const live = index === this.at().index && this.phase !== "setup";
    return { segmentId: e.segmentId, sync: live ? this.sync : clone(e.changes.at(-1)?.sync ?? e.record.sync) };
  }
  // The piece the Game Inputs are about: the one at the playhead, or before
  // the start the first one the set-up leads to.
  shownSegment(sync = this.sync) {
    const e = this.entries[this.at().index];
    if (e) return this.segments.get(e.segmentId) ?? null;
    if (!this.musicRoot) return null;
    const target = resolve(this.musicRoot, this.nodes, sync, this.settings).target,
      first = target && (this.nodes[target]?.type === SEGMENT ? target : createPlaylist(target, this.nodes, () => 0).next());
    return (first && this.segments.get(first)) || null;
  }
  // What the Library says of a cue the game's values silence, for that piece.
  warning(sync) {
    const segment = this.shownSegment(sync);
    if (!segment) return "";
    const key = segment.id + JSON.stringify(sync);
    if (this.memo.warning?.key !== key) this.memo.warning = { key, text: silenceNote(silenceAt(segment, this.nodes, sync, this.settings), "piece") };
    return this.memo.warning.text;
  }
  parameterList(activeConditions) {
    const segs = [],
      shown = this.shownSegment();
    if (shown) segs.push(shown);
    const drivers = activeConditions.map((c) => this.settings.switchGroups?.[c.id]).filter((d) => d?.points?.length);
    const key = JSON.stringify([segs.map((s) => s.id), activeConditions.map((c) => c.id)]);
    if (this.memo.parameters?.key !== key) {
      const found = new Map();
      for (const s of segs)
        for (const p of syncControls(s, this.nodes, this.settings).parameters) {
          const had = found.get(p.id);
          found.set(p.id, had ? { ...had, min: Math.min(had.min, p.min), max: Math.max(had.max, p.max) } : p);
        }
      for (const { parameter: id, points } of drivers) {
        const initial = parameterValue(id, null, this.settings);
        const p = found.get(id) ?? { id, initial, min: initial, max: initial };
        for (const [threshold] of points) {
          p.min = Math.min(p.min, threshold);
          p.max = Math.max(p.max, threshold);
        }
        found.set(id, p);
      }
      this.memo.parameters = { key, list: [...found.values()] };
    }
    const sync = this.effective();
    return this.memo.parameters.list.map((p) => ({
      id: p.id,
      name: this.settings?.names?.[p.id] ? groupName(p.id, this.settings) : "Game level",
      min: p.min,
      max: p.max,
      value: parameterValue(p.id, sync, this.settings),
      initial: p.initial,
    }));
  }
  snapshot() {
    const at = this.at(),
      t = this.timeline ? this.displayTime() : 0,
      playing = this.phase === "playing";
    const entries = this.entries.map((e, i) => {
      const state = i < at.index ? "past" : i === at.index ? "current" : "ahead";
      const rec = this.record.voice(e.voice),
        selected = this.selectedOf(e);
      let position = 0;
      if (state === "current") position = at.seconds;
      else if (state === "past")
        position = e.playedOut || !rec ? (e.playedOut ? e.duration : (e.endPos ?? e.duration)) : sec(Math.min(t, rec.stopAt) - rec.origin);
      const fade = state === "past" && rec ? fadeStart(rec.points) : null;
      return {
        id: e.id,
        name: e.name,
        path: e.path,
        duration: e.duration,
        entry: e.entry,
        exit: e.exit,
        position: clamp(position, 0, e.duration),
        state,
        fading: fade != null && t >= fade && t < rec.stopAt,
        history: e.history,
        layers: state === "current" && playing ? (this.layersOf(e.voice) ?? { total: 0, audible: 0 }) : (e.layers ?? { total: 0, audible: 0 }),
        options: e.options.map((o) => ({ ...o })),
        selected,
        isDefault: !e.picked && selected != null && this.armed?.index !== i,
        locked: false,
        holding: state === "current" && this.mode === "wait" && selected == null,
        waiting: this.armed?.index === i,
        inLibrary: !!this.inLibrary(e.segmentId),
        points: (e.points ??= this.record.points(e)),
        landings: this.landings(e, state === "current"),
      };
    });
    const current = this.entries[at.index];
    // A change held back shows as made, marked as waiting.
    const sync = this.effective(),
      waiting = new Set(this.queued?.ids);
    const roots = playing ? this.timeline.engine.lanes().map((l) => l.root) : this.roots;
    const activeConditions = conditions(roots, this.nodes, sync, this.settings);
    return {
      phase: this.phase,
      startEvents: this.starts.map((e) => ({ id: e.id, name: spaced(e.name) })),
      startEvent: this.startEvent,
      decisionMode: this.mode,
      inputTiming: this.inputWhen,
      warning: this.warning(sync),
      audition: this.trial ? { index: this.trial.index, id: this.trial.id } : null,
      canUndo: this.undos.length > 0,
      canRedo: this.redos.length > 0,
      conditions: activeConditions
        .filter((c) => !this.settings.switchGroups?.[c.id]?.points?.length)
        .map((c) => ({ ...c, waiting: waiting.has(c.id) })),
      parameters: this.parameterList(activeConditions).map((p) => ({ ...p, waiting: waiting.has(p.id) })),
      entries,
      nextTrackName: this.nextTrackName(current),
      current: current ? { index: at.index, name: current.name, position: at.seconds, duration: current.duration } : null,
      timeline: this.overview(),
      canDownload: this.entries.length > 0 && !this.busy,
      busy: this.busy,
    };
  }
}
