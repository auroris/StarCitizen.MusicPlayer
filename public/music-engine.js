// Deterministic emulator of the Wwise interactive-music runtime: switch
// containers, playlists, segments, transition rules, stingers, event cues and
// the silent "logic controller" lanes that set game sync on timers. No audio,
// no loading, no listener log: it exposes its schedule (voices()) and what
// happened (notifications); a host renders the one and a session layer reads
// the other. All state is plain JSON (snapshot/restore/fork).
//
// ── Construction ──────────────────────────────────────────────────────────
//   new MusicEngine({ nodes, segments, media, settings, seed, time })
//     nodes     catalog objects by id (switch/playlist/segment/event/action)
//     segments  Map of segment id → segment (tracks, clips, markers)
//     media     source id → { audio, silent }. A clip whose source is "0",
//               missing here or silent is silent; a segment of only silent
//               clips is "silent": it draws no takes, commits without LEAD.
//     settings  { stateGroups, switchGroups, parameters, names }
//     seed      uint32. Every random draw (takes, playlists, random markers)
//               uses keyed(seed, kind|lane root|time|id): it depends on where
//               in the simulation it happens, never on draws made before.
//     time      start time in samples (default 0)
//
// ── Time base ─────────────────────────────────────────────────────────────
//   Integer samples at RATE = 48000 per second; every comparison is exact.
//   Authored milliseconds are converted once (fromMs); use fromSeconds,
//   toSeconds and toMs at the edge. MARGIN = 2400 (50 ms): the soonest
//   anything decided now can start ("Immediate" sync, a lane's first piece).
//   LEAD = 48000 (1 s): a voice with audio is committed LEAD before its start
//   (takes frozen; from then it is not dropped by a change); a pending
//   transition with audio commits LEAD before its first new sound
//   (commitAt); silent ones commit at their start.
//
// ── Driving it ────────────────────────────────────────────────────────────
//   advance(to)      processes every internal event (delayed actions, event
//                    cues, entries, commits, fades, ends) with time < to,
//                    each at its own timestamp, then sets time = to. Returns
//                    and clears the notifications produced since the last
//                    advance()/take(), commands included. One advance or a
//                    thousand small ones give the same result.
//   command(cmd)     applies a plain-JSON command at cmd.at (default: now;
//                    never in the past; a later `at` advances there first).
//                    Commands stamped t apply before internal events at t:
//                    commands sharing a timestamp act as one batch, and a
//                    command at exactly an event's time (a pending
//                    transition's commitAt, say) still comes first. A replay
//                    log is the list of commands with their `at`.
//   take()           returns and clears pending notifications.
//   nextEventTime()  time of the next internal event, or null.
//
// ── Commands (Wwise API vocabulary) ───────────────────────────────────────
//   { type: "postEvent", event }
//       Runs the event's actions, nested PlayEvent flattened. Delayed actions
//       fire later at their own time. Play starts a lane per music root (one
//       lane per root), Stop ends that lane at once, Trigger fires stingers,
//       Seek is counted ("seek skipped"), a Play of a non-music object too.
//   { type: "setState", group, value }     value null clears it
//   { type: "setSwitch", group, value }    (states and switches share sync.groups)
//   { type: "setParameter", parameter, value }   RTPC; value null resets
//   { type: "resetParameter", parameter }
//   { type: "setGameSync", groups?: {id: value|null},
//       parameters?: {id: number|null} }   several changes, one re-resolution
//   { type: "postTrigger", trigger }
//   { type: "stopLane", root }   { type: "stopAll" }
//   On every game-sync change each lane re-resolves its switch hierarchy: an
//   unchanged target does nothing, returning to the current target cancels a
//   pending transition, anything else plans one (replacing a pending one).
//   Lanes start only through Play actions; an exhausted playlist leaves its
//   lane idle.
//
// ── Not part of the runtime: preview and seeking ─────────────────────────
//   These are the only additions beyond Wwise behaviour; neither changes
//   what the simulation does.
//   preview(commands?, { until?, stop? })
//       What would happen from now, the engine left untouched (runs on a
//       fork): `commands` are hypothetical commands ({at?} >= now; applied in
//       time order, before events at the same time). Runs to `until`
//       (default now + 60 s) or until stop(notification) returns true after
//       the batch that produced it. Returns { time, notes, voices, sync,
//       lanes }: notes are the notifications; voices the last state of every
//       voice listed at any point, with gone: the time it left (or null).
//   MusicTimeline (music-engine-timeline.js): a seed and an ordered command
//       log with snapshots, giving the engine state at any time (seek), with
//       append at the current time and truncation after a time (branching).
//
// ── Queries (plain copies) ────────────────────────────────────────────────
//   time, gameSync(), stats(), lanes(), voices(), nextEventTime(),
//   snapshot(), restore(snapshot) (returns this), fork(), silent(segmentId),
//   audible(targetId)
//   voices(): every voice of every lane, planned and sounding:
//     [{ id, lane, root, kind: "segment"|"bridge"|"stinger",
//        role: "start"|"playlist"|"transition"|"bridge"|"stinger",
//        segment, takes, silent, origin, start, offset, entryAt, exitAt,
//        stopAt, endAt, points, sync, planned, committed }]
//     origin: where the segment's time 0 lands; offset = start - origin.
//     points: gain breakpoints [time, gain, jump]; a non-jump point ramps
//     linearly from the previous one (curves come as 16 linear pieces).
//     sync: the game sync the piece entered under (null until it enters;
//     a stinger's: when triggered). planned: part of a pending transition
//     (may still be cancelled or moved). Only committed voices may sound; a
//     queued piece a pending transition replaces is never committed.
//     Ids are stable across advance, snapshot and restore. start, offset
//     and takes may change until committed; points and stopAt until stopAt.
//     A voice leaves the list when dropped or after its stopAt (a current
//     piece stays until the next playlist piece enters).
//   lanes(): [{ id, root, target, steps, cur, next, floating, pending:
//     { target, sync, boundary, cue, fallback, startAt, commitAt, voices }
//     | null, idle, audible }]
//     audible: the target has a segment with audio (silent logic lanes: false)
//
// ── Notifications [{ kind, at, ... }] (at in samples, in order) ───────────
//   laneStarted {lane, root}    laneStopped {lane, root, reason: "stop"}
//   laneIdle {lane, root}       nothingToPlay {lane, root, target}
//   pieceEntered {lane, root, voice, segment, voiceKind, role, target, steps,
//     entryAt, transition, playlist}
//   transitionPlanned {lane, root, from, target, sync, boundary, cue,
//     fallback, startAt, commitAt, voices, dest, bridge,
//     notes: ["jumpMissing"|"bridgeMissing"|"entryFallback"]}
//   transitionCancelled {lane, root, target, reason: "returned"|"replaced"|"stopped"}
//   transitionCommitted {lane, root, target, boundary}
//   eventPosted {event, source}   cueFired {lane, root, voice, event, cueAt}
//   gameSyncChanged {changes: [{type: "group"|"parameter", id, before, after}],
//     source}  source: {type: "command"} | {type: "command"|"cue", event, ...}
//     | {type: "delayed", event}; a cue source names its lane, root, voice.
//   stingerScheduled {lane, root, voice, trigger, segment, host}
//   count {what, total}   the conductor's `stats` counters, also in stats()
import { applyEffects, eventEffects, resolve } from "./music-logic.js";
import { followSwitches, shape } from "./wwise.js";
import {
  Catalog,
  MUSIC,
  PLAIN,
  PLAYLIST,
  RATE,
  cueHash,
  destinationRule,
  fade,
  fadePoints,
  fromMs,
  keyed,
  sourceRule,
  valueAt,
} from "./music-engine-catalog.js";

export {
  RATE,
  cueHash,
  fromMs,
  fromSeconds,
  toMs,
  toSeconds,
} from "./music-engine-catalog.js";
export const MARGIN = fromMs(50),
  LEAD = RATE;
const SYNCS = new Set(["Immediate", "NextBeat", "NextBar", "NextGrid", "NextMarker", "NextUserMarker", "ExitMarker"]);
const PASSES = 1000;
const PREVIEW = 60 * RATE;

const copy = (x) => (x === undefined ? undefined : structuredClone(x));
const cloneSync = (s) => ({ groups: { ...s?.groups }, parameters: { ...s?.parameters } });
const sameEntries = (a = {}, b = {}) => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => k in b && a[k] === b[k]);
};
const sameSync = (a, b) => sameEntries(a.groups, b.groups) && sameEntries(a.parameters, b.parameters);

export class MusicEngine {
  constructor({ nodes, segments, media = {}, settings = {}, seed = 0, time = 0, catalog }) {
    this.catalog = catalog ?? new Catalog({ nodes, segments, media, settings });
    this.state = {
      version: 1,
      time,
      seed: seed >>> 0,
      uid: 0,
      sync: { groups: {}, parameters: {} },
      sequences: {},
      delayed: [],
      lanes: [],
      voices: {},
      stats: {},
    };
    this.outbox = [];
    this.iterators = new Map();
  }
  get nodes() {
    return this.catalog.nodes;
  }
  get settings() {
    return this.catalog.settings;
  }
  get time() {
    return this.state.time;
  }

  // ── Public surface ───────────────────────────────────────────────────────
  advance(to) {
    if (!Number.isInteger(to)) throw TypeError("advance() takes integer samples");
    this.runTo(to);
    return this.take();
  }
  runTo(to) {
    const s = this.state;
    for (let t = this.nextEventTime(); t != null && t < to; t = this.nextEventTime()) {
      s.time = t;
      let passes = 0;
      do {
        if (++passes > PASSES) throw Error("Music engine: events keep falling due at " + t);
        this.step(t);
      } while (this.nextEventTime() === t);
    }
    if (to > s.time) s.time = to;
  }
  take() {
    const out = this.outbox;
    this.outbox = [];
    return out;
  }
  command(cmd) {
    const at = cmd.at ?? this.state.time;
    if (!Number.isInteger(at)) throw TypeError("command time must be integer samples");
    if (at < this.state.time) throw RangeError("command at " + at + " is before engine time " + this.state.time);
    if (at > this.state.time) this.runTo(at);
    const run = Object.hasOwn(this.commands, cmd.type) && this.commands[cmd.type];
    if (!run) throw Error("Unknown music engine command: " + cmd.type);
    run.call(this, cmd);
  }
  commands = {
    postEvent(c) {
      this.post(c.event, this.state.time, { type: "command" });
    },
    setState(c) {
      this.setGameSync({ groups: { [c.group]: c.value } });
    },
    setSwitch(c) {
      this.setGameSync({ groups: { [c.group]: c.value } });
    },
    setParameter(c) {
      this.setGameSync({ parameters: { [c.parameter]: c.value } });
    },
    resetParameter(c) {
      this.setGameSync({ parameters: { [c.parameter]: null } });
    },
    setGameSync(c) {
      this.setGameSync(c);
    },
    postTrigger(c) {
      this.triggerStinger(String(c.trigger));
    },
    stopLane(c) {
      this.stopLane(c.root, "stop");
    },
    stopAll() {
      for (const lane of [...this.state.lanes]) this.stopLane(lane.root, "stop");
    },
  };
  // Hypothetical commands run on a fork, so this engine is left as it was.
  preview(commands = [], { until, stop } = {}) {
    const f = this.fork(),
      end = until ?? f.time + PREVIEW,
      queue = commands.map((c) => ({ ...c, at: c.at ?? f.time })).sort((a, b) => a.at - b.at),
      notes = [],
      seen = new Map();
    const look = (at) => {
      const listed = new Set();
      for (const v of f.voices()) {
        listed.add(v.id);
        seen.set(v.id, { ...v, gone: null });
      }
      for (const v of seen.values()) if (v.gone == null && !listed.has(v.id)) v.gone = at;
    };
    const take = (at, list) => {
      notes.push(...list);
      look(at);
      return !!stop && list.some(stop);
    };
    look(f.time);
    for (;;) {
      const c = queue[0],
        t = f.nextEventTime();
      if (c && c.at <= end && (t == null || c.at <= t)) {
        queue.shift();
        f.command(c);
        if (take(c.at, f.take())) break;
      } else if (t != null && t < end) {
        if (take(t, f.advance(t + 1))) break;
      } else {
        f.advance(Math.max(f.time, end));
        break;
      }
    }
    return { time: f.time, notes, voices: [...seen.values()], sync: f.gameSync(), lanes: f.lanes() };
  }
  gameSync() {
    return cloneSync(this.state.sync);
  }
  stats() {
    return { ...this.state.stats };
  }
  silent(segmentId) {
    return this.catalog.silent(segmentId);
  }
  audible(target) {
    return this.catalog.audible(target);
  }
  snapshot() {
    return structuredClone(this.state);
  }
  restore(snapshot) {
    this.state = structuredClone(snapshot);
    this.outbox = [];
    this.iterators = new Map();
    return this;
  }
  fork() {
    return new MusicEngine({ catalog: this.catalog }).restore(this.state);
  }
  voices() {
    const out = [];
    for (const lane of this.state.lanes)
      for (const id of [...lane.items, ...(lane.pending?.items ?? [])]) {
        const v = this.voice(id);
        out.push({
          id: v.id,
          lane: v.lane,
          root: v.root,
          kind: v.kind,
          role: v.role,
          segment: v.segment,
          takes: copy(v.takes),
          silent: v.silent,
          origin: v.origin,
          start: v.start,
          offset: v.start - v.origin,
          entryAt: v.entryAt,
          exitAt: v.exitAt,
          stopAt: v.stopAt,
          endAt: v.endAt,
          points: copy(v.points),
          sync: copy(v.sync),
          planned: !!v.planned,
          committed: v.committed,
        });
      }
    return out;
  }
  lanes() {
    return this.state.lanes.map((lane) => {
      const p = lane.pending;
      return {
        id: lane.id,
        root: lane.root,
        target: lane.target,
        steps: copy(lane.steps),
        cur: lane.cur,
        next: lane.next,
        floating: copy(lane.floating),
        pending: p && {
          target: p.target,
          sync: p.sync,
          boundary: p.boundary.at,
          cue: p.boundary.cue?.name ?? null,
          fallback: p.boundary.fallback,
          startAt: p.startAt,
          commitAt: this.commitAt(p),
          voices: [...p.items],
        },
        idle: lane.idle,
        audible: lane.target ? this.catalog.audible(lane.target) : false,
      };
    });
  }

  // ── Plumbing ─────────────────────────────────────────────────────────────
  notify(kind, data = {}) {
    this.outbox.push({ ...data, kind, at: this.state.time });
  }
  count(what) {
    const stats = this.state.stats;
    stats[what] = (stats[what] ?? 0) + 1;
    this.notify("count", { what, total: stats[what] });
  }
  rng(key) {
    return keyed(this.state.seed, key);
  }
  voice(id) {
    return id == null ? null : (this.state.voices[id] ?? null);
  }
  lane(root) {
    return this.state.lanes.find((l) => l.root === root) ?? null;
  }
  laneInfo(lane) {
    return { lane: lane.id, root: lane.root };
  }
  // A playlist position {spec, count}; the iterator is rebuilt on demand.
  newCursor(lane, target, jump = null, key, first = null) {
    key ??= "c|" + lane.root + "|" + this.state.time + "|" + target;
    if (jump) this.count(this.catalog.jumpItem(target, jump) ? "jump to item" : "jump target missing");
    return { spec: { target, jump, key, first }, count: 0 };
  }
  draw(cursor) {
    const key = JSON.stringify(cursor.spec);
    let c = this.iterators.get(key);
    if (!c || c.count !== cursor.count) {
      c = { it: this.catalog.playlist(cursor.spec, (k) => this.rng(k)), count: 0 };
      for (; c.count < cursor.count; c.count++) c.it.next();
      this.iterators.set(key, c);
    }
    c.count++;
    cursor.count++;
    return c.it.next();
  }
  nextId(lane) {
    return lane.ahead.length ? lane.ahead.shift() : lane.cursor ? this.draw(lane.cursor) : null;
  }
  // The takes a piece plays: Random tracks draw, Sequence tracks step their
  // counter, switch tracks follow the game sync.
  takes(lane, id) {
    if (this.catalog.silent(id)) return null;
    const segment = this.catalog.segments.get(id),
      takes = {},
      random = this.rng("t|" + lane.root + "|" + this.state.time + "|" + id),
      seq = this.state.sequences;
    for (const track of segment.tracks) {
      const subs = [...new Set(track.clips.map((c) => c.trackID))];
      const type = track.trackType?.label;
      let pick = subs[0];
      if (type === "Random" && subs.length > 1) pick = subs[Math.floor(random() * subs.length)];
      if (type === "Sequence" && subs.length > 1) {
        const k = seq[track.id] ?? 0;
        seq[track.id] = k + 1;
        pick = subs[k % subs.length];
      }
      if (pick !== undefined) takes[track.id] = pick;
    }
    return followSwitches(takes, segment, this.nodes, this.state.sync, this.settings);
  }
  // One scheduled instance of a segment: position `at` of the segment lands
  // on `anchor`; with `pre` the part before it plays too.
  item(lane, id, { anchor, at, pre, kind = "segment", role, takes = null, voiceId }) {
    const s = this.catalog.segment(id),
      origin = anchor - at,
      start = pre ? origin : anchor;
    const v = {
      id: voiceId ?? "v" + ++this.state.uid,
      lane: lane.id,
      root: lane.root,
      kind,
      role: role ?? kind,
      segment: id,
      silent: s.silent,
      takes: s.silent ? null : takes,
      origin,
      start,
      entryAt: anchor,
      exitAt: origin + s.exit,
      endAt: origin + s.length,
      stopAt: origin + s.length,
      points: [[start, 1, true]],
      cues: s.events.filter((q) => origin + q.at >= start).map((q) => ({ at: origin + q.at, event: q.event })),
      committed: false,
      planned: false,
      fresh: false,
      fromCursor: false,
      then: null,
      host: null,
      playlistFade: null,
      fadeOutAt: null,
      sync: null,
    };
    this.state.voices[v.id] = v;
    return v;
  }
  removeVoice(id) {
    delete this.state.voices[id];
  }

  // ── Game sync and events ─────────────────────────────────────────────────
  setGameSync({ groups = {}, parameters = {} }) {
    const next = cloneSync(this.state.sync);
    for (const [g, v] of Object.entries(groups ?? {}))
      if (v == null || v === "") delete next.groups[g];
      else next.groups[g] = String(v);
    for (const [p, v] of Object.entries(parameters ?? {}))
      if (v == null) delete next.parameters[p];
      else next.parameters[p] = Number(v);
    if (sameSync(next, this.state.sync)) return;
    this.changeSync(next, { type: "command" });
  }
  post(eventId, at, source) {
    const effects = eventEffects(eventId, this.nodes);
    const now = effects.filter((e) => e.delayMs <= 0);
    const delayed = this.state.delayed;
    for (const e of effects)
      if (e.delayMs > 0) delayed.push({ due: at + fromMs(e.delayMs), effect: e, event: eventId });
    delayed.sort((a, b) => a.due - b.due);
    this.notify("eventPosted", { event: eventId, source });
    this.apply(now, { ...source, event: eventId });
  }
  apply(effects, source) {
    const s = this.state,
      values = effects.filter((e) => e.kind === "group" || e.kind === "parameter"),
      lanes = s.lanes.length;
    for (const e of effects)
      if (e.kind === "play") this.startLane(e.id);
      else if (e.kind === "stop") this.stopLane(e.id, "stop");
      else if (e.kind === "trigger") this.triggerStinger(e.id);
      else if (e.kind === "seek") this.count("seek skipped");
    const applied = applyEffects(s.sync, values, this.settings),
      next = { groups: applied.groups, parameters: applied.parameters };
    if (!sameSync(next, s.sync)) this.changeSync(next, source);
    else if (s.lanes.length !== lanes) this.reresolve();
  }
  changeSync(next, source) {
    const before = this.state.sync,
      changes = [];
    for (const [type, key] of [["group", "groups"], ["parameter", "parameters"]])
      for (const id of new Set([...Object.keys(before[key]), ...Object.keys(next[key])]))
        if (before[key][id] !== next[key][id])
          changes.push({ type, id, before: before[key][id] ?? null, after: next[key][id] ?? null });
    this.state.sync = next;
    this.notify("gameSyncChanged", { changes, source });
    this.refreshTakes();
    this.reresolve();
  }
  // Switch tracks follow the game sync until their piece is committed.
  refreshTakes() {
    const { sync } = this.state,
      move = (id, takes) => {
        if (!takes) return takes;
        const moved = followSwitches({ ...takes }, this.catalog.segments.get(id), this.nodes, sync, this.settings);
        return sameEntries(moved, takes) ? takes : moved;
      };
    for (const lane of this.state.lanes) {
      for (const id of lane.items) {
        const v = this.voice(id);
        if (!v.committed) v.takes = move(v.segment, v.takes);
      }
      const p = lane.pending;
      if (p) {
        for (const id of p.items) {
          const v = this.voice(id);
          v.takes = move(v.segment, v.takes);
        }
        if (p.dest) p.destTakes = move(p.dest, p.destTakes);
        if (p.bridge) p.bridge.takes = move(p.bridge.segment, p.bridge.takes);
      }
      if (lane.floating) lane.floating.takes = move(lane.floating.segment, lane.floating.takes);
    }
  }
  reresolve() {
    for (const lane of [...this.state.lanes]) {
      const r = resolve(lane.root, this.nodes, this.state.sync, this.settings);
      lane.steps = r.steps;
      const aim = lane.pending ? lane.pending.target : lane.target;
      if (!lane.unresolved && r.target === aim) continue;
      if (lane.pending && r.target === lane.target) {
        this.cancelPlan(lane, "returned");
        continue;
      }
      this.plan(lane, r.target);
    }
  }

  // ── Lanes ────────────────────────────────────────────────────────────────
  startLane(root) {
    if (this.lane(root)) return null;
    if (!MUSIC.has(this.nodes[root]?.type)) return void this.count("non-music play skipped");
    const lane = {
      id: "L" + ++this.state.uid,
      root,
      target: null,
      unresolved: true,
      steps: [],
      items: [],
      cur: null,
      next: null,
      pending: null,
      floating: null,
      cursor: null,
      ahead: [],
      lastExits: {},
      stingerUntil: {},
      idle: false,
    };
    this.state.lanes.push(lane);
    this.notify("laneStarted", this.laneInfo(lane));
    return lane;
  }
  stopLane(root, reason) {
    const lane = this.lane(root);
    if (!lane) return;
    if (lane.pending) this.cancelPlan(lane, "stopped");
    for (const id of lane.items) this.removeVoice(id);
    this.state.lanes = this.state.lanes.filter((l) => l !== lane);
    this.notify("laneStopped", { ...this.laneInfo(lane), reason });
  }
  queueFirst(lane) {
    const id = this.nextId(lane);
    if (!this.catalog.has(id))
      return void this.notify("nothingToPlay", { ...this.laneInfo(lane), target: lane.target });
    lane.floating = { segment: id, takes: this.takes(lane, id) };
  }
  // The next piece of the playlist, its entry cue on the current one's exit cue.
  queueNext(lane) {
    const cur = this.voice(lane.cur),
      now = this.state.time;
    if (!cur || lane.next || lane.target == null || cur.kind !== "segment") return;
    const id = this.nextId(lane),
      fromCursor = id != null;
    if (!this.catalog.has(id)) return;
    const found = this.catalog.rule(cur.segment, id);
    const a = found ? sourceRule(found.a) : PLAIN.a,
      b = found ? destinationRule(found.b) : PLAIN.b;
    if (found && found.sync !== "ExitMarker") this.count("playlist rule at exit");
    const entry = this.catalog.segment(id).entry,
      pre = b.preEntry;
    // A piece whose exit cue has already passed when it is queued (a piece
    // shorter than the margin) does not have its opening clipped.
    const anchor = cur.exitAt < now + MARGIN ? now + MARGIN + (pre ? entry : 0) : cur.exitAt;
    const next = this.item(lane, id, { anchor, at: entry, pre, role: "playlist", takes: this.takes(lane, id) });
    next.fromCursor = fromCursor;
    if (this.nodes[found?.container]?.type === PLAYLIST) {
      this.fadeIn(next, anchor, b);
      next.playlistFade = a;
    } else if (!a.postExit) this.cut(cur, anchor, PLAIN.a, false);
    lane.items.push(next.id);
    lane.next = next.id;
  }
  triggerStinger(trigger) {
    const now = this.state.time;
    for (const lane of this.state.lanes) {
      const until = lane.stingerUntil[trigger];
      if (!lane.cur || (until != null && now < until)) continue;
      const p = lane.pending;
      for (const hostId of [lane.cur, p?.items.at(-1) ?? lane.next]) {
        const host = this.voice(hostId);
        if (!host) break;
        const rule = this.catalog.stinger(host.segment, trigger);
        if (!this.catalog.has(rule?.SegmentID)) {
          if (+rule?.SegmentID) this.count("stinger segment missing");
          break;
        }
        const entry = this.catalog.segment(rule.SegmentID).entry;
        const earliest = Math.max(host.entryAt, now + MARGIN + entry);
        const point = this.syncPoint(
          lane,
          { sync: rule.SyncPlayAt?.label ?? "Immediate", filter: +rule.uCueFilterHash ? String(rule.uCueFilterHash) : null },
          earliest,
          [host],
        );
        const limit = hostId === lane.cur && p ? Math.min(host.exitAt, p.boundary.at) : host.exitAt;
        if (!point.fallback && point.at <= Math.min(limit, host.stopAt)) {
          const v = this.item(lane, rule.SegmentID, {
            anchor: point.at,
            at: entry,
            pre: true,
            kind: "stinger",
            takes: this.takes(lane, rule.SegmentID),
          });
          v.host = hostId;
          v.sync = cloneSync(this.state.sync);
          lane.items.push(v.id);
          if (+rule.DontRepeatTime > 0) lane.stingerUntil[trigger] = point.at + fromMs(rule.DontRepeatTime);
          this.notify("stingerScheduled", { ...this.laneInfo(lane), voice: v.id, trigger, segment: v.segment, host: hostId });
          break;
        }
        if (!+rule.numSegmentLookAhead) break;
      }
    }
  }

  // ── Transitions ──────────────────────────────────────────────────────────
  // What a change to `target` starts if the lane leaves `src`: the rule, the
  // first piece and its takes, the transition segment.
  foresee(lane, src, target) {
    const probe = this.newCursor(lane, target),
      probeFirst = this.catalog.playlist(probe.spec, (k) => this.rng(k)).next(),
      probeDest = this.catalog.has(probeFirst) ? probeFirst : null;
    const w = { probeFirst, probeDest };
    if (!probeDest) return w;
    w.found = this.catalog.rule(src.segment, probeFirst);
    const jump = w.found ? destinationRule(w.found.b).jump : null;
    const missing = this.state.stats["jump target missing"];
    w.cursor = this.newCursor(lane, target, jump);
    w.jumpMissing = this.state.stats["jump target missing"] !== missing;
    const first = this.draw(w.cursor);
    w.dest = this.catalog.has(first) ? first : probeDest;
    w.takes = this.takes(lane, w.dest);
    if (w.found && +w.found.rule.AllocTransObjectFlag) {
      const obj = w.found.rule.AkMusicTransitionObject;
      w.bridge = this.catalog.has(obj?.segmentID)
        ? {
            segment: obj.segmentID,
            preEntry: !!+obj.bPlayPreEntry,
            fadeIn: fade(obj.fadeInParams),
            fadeOut: { ...fade(obj.fadeOutParams), postExit: !!+obj.bPlayPostExit },
            takes: this.takes(lane, obj.segmentID),
          }
        : {};
    }
    return w;
  }
  plan(lane, target) {
    const src = this.voice(lane.cur) ?? this.voice(lane.next),
      now = this.state.time;
    this.cancelPlan(lane, "replaced");
    lane.unresolved = false;
    if (!src) {
      for (const id of lane.items) this.removeVoice(id);
      Object.assign(lane, { items: [], cur: null, next: null, floating: null, target, ahead: [] });
      if (!target) return void this.notify("nothingToPlay", { ...this.laneInfo(lane), target });
      lane.cursor = this.newCursor(lane, target);
      return void this.queueFirst(lane);
    }
    const p = { target, from: lane.target, at: now, notes: [], items: [] };
    const w = target ? this.foresee(lane, src, target) : null;
    if (target && !w.probeDest) {
      p.target = null;
      this.notify("nothingToPlay", { ...this.laneInfo(lane), target });
    }
    const found = p.target ? w.found : null;
    p.a = found ? sourceRule(found.a) : PLAIN.a;
    p.b = found ? destinationRule(found.b) : PLAIN.b;
    p.sync = SYNCS.has(p.a.sync) ? p.a.sync : "ExitMarker";
    p.filter = p.a.filter;
    if (p.target && !found) this.count("no rule");
    if (p.target) {
      if (w.jumpMissing) p.notes.push("jumpMissing");
      p.cursor = w.cursor;
      p.dest = w.dest;
      p.destTakes = w.takes;
      p.bridge = null;
      if (w.bridge?.segment) {
        p.bridge = w.bridge;
        this.count("transition segment");
      } else if (w.bridge) {
        p.notes.push("bridgeMissing");
        this.count("transition segment missing");
      }
    }
    p.boundary = this.syncPoint(lane, p, now + MARGIN);
    this.layout(lane, p);
    lane.pending = p;
    this.notify("transitionPlanned", this.planInfo(lane, p));
  }
  planInfo(lane, p) {
    return {
      ...this.laneInfo(lane),
      from: p.from,
      target: p.target,
      sync: p.sync,
      boundary: p.boundary.at,
      cue: p.boundary.cue?.name ?? null,
      fallback: p.boundary.fallback,
      startAt: p.startAt,
      commitAt: this.commitAt(p),
      voices: [...p.items],
      dest: p.dest ?? null,
      bridge: p.bridge?.segment ?? null,
      notes: [...p.notes],
    };
  }
  commitAt(p) {
    const silent = p.items.every((id) => this.voice(id).silent);
    return p.startAt - (silent ? 0 : LEAD);
  }
  // The first point at or after `earliest` where the rule lets the music
  // leave: searched in the current piece, then in the one queued after it.
  syncPoint(lane, p, earliest, candidates = [this.voice(lane.cur), this.voice(lane.next)]) {
    if (p.sync === "Immediate") return { at: earliest, item: null, cue: null, fallback: false };
    for (const item of candidates) {
      if (!item || item.kind === "bridge") continue;
      const s = this.catalog.segment(item.segment),
        barAt = item.origin + s.entry,
        lo = Math.max(earliest, item.entryAt),
        hi = Math.min(item.exitAt, item.stopAt);
      if (lo > hi) continue;
      const marks = s.marks.map((m) => ({ name: m.name, at: item.origin + m.at }));
      let at = null,
        cue = null;
      if (p.sync === "NextBeat" || p.sync === "NextBar" || p.sync === "NextGrid")
        at = this.catalog.gridPoint(item.segment, p.sync, barAt, lo);
      else if (p.sync === "NextMarker")
        at = [barAt, item.exitAt, ...marks.map((m) => m.at)].filter((t) => t >= lo).sort((x, y) => x - y)[0] ?? null;
      else if (p.sync === "EntryMarker") at = barAt >= lo ? barAt : null;
      else if (p.sync === "NextUserMarker") {
        cue = marks.find((m) => m.at >= lo && (!p.filter || cueHash(m.name) === p.filter)) ?? null;
        at = cue?.at ?? null;
      } else at = item.exitAt >= lo ? item.exitAt : null;
      if (at != null && at <= hi) return { at, item: item.id, cue, fallback: false };
    }
    const next = this.voice(lane.next),
      last = next?.kind === "segment" ? next : this.voice(lane.cur);
    if (last && Math.min(last.exitAt, last.stopAt) >= earliest)
      return { at: Math.min(last.exitAt, last.stopAt), item: last.id, cue: null, fallback: true };
    return { at: earliest, item: null, cue: null, fallback: true };
  }
  // Places the new pieces of a planned change around its boundary.
  layout(lane, p) {
    const B = p.boundary.at,
      ids = [...p.items];
    for (const id of ids) {
      this.dropStingers(lane, id);
      this.removeVoice(id);
    }
    p.items = [];
    const sourceStart = p.a.time > 0 ? B + p.a.offset - p.a.time : B;
    if (!p.target) return void (p.startAt = Math.min(B, sourceStart));
    let anchor = B;
    if (p.bridge) {
      const { segment, preEntry, fadeIn, fadeOut, takes } = p.bridge;
      const bridge = this.item(lane, segment, {
        anchor: B,
        at: this.catalog.segment(segment).entry,
        pre: preEntry,
        kind: "bridge",
        takes,
        voiceId: ids.shift(),
      });
      this.fadeIn(bridge, B, fadeIn);
      this.cut(bridge, bridge.exitAt, fadeOut, true);
      anchor = bridge.exitAt;
      p.items.push(bridge.id);
    }
    const s = this.catalog.segment(p.dest),
      b = p.b,
      type = b.entry,
      custom = s.marks.filter((m) => m.at < s.exit),
      source = this.voice(p.boundary.item);
    let at = s.entry,
      pre = b.preEntry;
    if (b.matchCue && p.boundary.cue) {
      const same = custom.find((m) => m.name === p.boundary.cue.name);
      if (same) ((at = same.at), (pre = false));
    } else if (type === "LastExitTime") {
      const position = lane.lastExits[p.dest];
      if (position != null && position >= 0 && position < s.exit) ((at = position), (pre = false));
    } else if (type === "SameTime" && source && !p.bridge) {
      const position = B - source.origin;
      if (position < s.exit) ((at = position), (pre = false));
      else this.count("same time past exit");
    } else if (type === "RandomMarker" || type === "RandomUserMarker") {
      const options = [
        ...(type === "RandomMarker" ? [{ at: s.entry }] : []),
        ...custom.filter((m) => !b.filter || cueHash(m.name) === b.filter),
      ];
      if (options.length) {
        const random = this.rng("m|" + lane.root + "|" + p.at + "|" + p.dest);
        at = options[Math.floor(random() * options.length)].at;
        pre = false;
      } else this.count("random marker missing");
    } else if (type !== "EntryMarker") {
      p.notes.push("entryFallback");
      this.count(type + " entry");
    }
    const dest = this.item(lane, p.dest, {
      anchor,
      at,
      pre,
      role: "transition",
      takes: p.destTakes,
      voiceId: ids.shift(),
    });
    dest.fresh = true;
    dest.fromCursor = true;
    this.fadeIn(dest, anchor, b);
    p.items.push(dest.id);
    for (const id of p.items) this.voice(id).planned = true;
    p.startAt = Math.min(sourceStart, ...p.items.map((id) => this.voice(id).start));
  }
  fadeIn(item, anchor, params) {
    const T = params?.time;
    if (!(T > 0)) return;
    const from = anchor + params.offset;
    if (from + T <= item.start) return;
    const s = Math.max(from, item.start),
      g = (s - from) / T;
    item.points = [[item.start, 0, true]];
    fadePoints(item.points, s, from + T - s, g, 1, params.curve, shape);
  }
  // Ends an item at `B` the way the rule's source side says: a fade, a cut at
  // the sync point, or the rest of the piece after its exit cue.
  cut(item, B, params, atExit) {
    const T = params.time,
      keep = (t) => item.points.filter(([at]) => at < t);
    let stop;
    if (T > 0) {
      // A source offset places the end of the fade relative to the sync point.
      const end = B + params.offset,
        from = end - T;
      stop = Math.min(item.endAt, end);
      if (from >= item.stopAt) return;
      item.fadeOutAt = from;
      const points = keep(from);
      fadePoints(points, from, T, valueAt(item.points, from), 0, params.curve, shape);
      item.points = points;
    } else {
      stop = params.postExit && atExit ? item.endAt : B;
      if (stop >= item.stopAt) return;
      item.points = [...keep(stop), [stop, 0, true]];
    }
    item.stopAt = Math.max(item.start, Math.min(item.stopAt, stop));
  }
  commitPending(lane, p) {
    const B = p.boundary.at,
      keep = p.boundary.item,
      now = this.state.time;
    const leaving = this.voice(keep ?? lane.cur);
    if (leaving) lane.lastExits[leaving.segment] = B - leaving.origin;
    // Pieces queued but not yet sounding give way, held-back ones whose start
    // has passed included, except the one whose cue the change waits for.
    for (const id of [...lane.items]) {
      const v = this.voice(id);
      if (!v || v.kind === "stinger") continue;
      if (v.start >= B || (id !== keep && id !== lane.cur && (v.start > now || !v.committed))) this.drop(lane, id);
      else if (id === lane.cur || id === lane.next)
        this.cut(v, B, p.a, p.sync === "ExitMarker" && B === v.exitAt);
    }
    lane.next = null;
    lane.pending = null;
    lane.target = p.target;
    lane.ahead = [];
    lane.cursor = p.target ? p.cursor : null;
    const [first, second] = p.items;
    if (second) this.voice(first).then = second;
    for (const id of p.items) {
      this.voice(id).planned = false;
      lane.items.push(id);
    }
    lane.next = first ?? null;
    this.notify("transitionCommitted", { ...this.laneInfo(lane), target: p.target, boundary: B });
  }
  cancelPlan(lane, reason) {
    const p = lane.pending;
    if (!p) return;
    for (const id of p.items) {
      this.dropStingers(lane, id);
      this.removeVoice(id);
    }
    lane.pending = null;
    this.notify("transitionCancelled", { ...this.laneInfo(lane), target: p.target, reason });
  }
  drop(lane, id) {
    this.removeVoice(id);
    lane.items = lane.items.filter((i) => i !== id);
    if (lane.next === id) lane.next = null;
    // A current piece promoted before it sounds can still give way.
    if (lane.cur === id) lane.cur = null;
    for (const i of lane.items) {
      const v = this.voice(i);
      if (v.then === id) v.then = null;
    }
    this.dropStingers(lane, id);
  }
  // Stingers placed on a piece that will not play go with it; one already
  // sounding finishes.
  dropStingers(lane, host) {
    for (const id of [...lane.items]) {
      const v = this.voice(id);
      if (v && v.host === host && (!v.committed || v.start > this.state.time)) this.drop(lane, id);
    }
  }

  // ── Time ─────────────────────────────────────────────────────────────────
  // A queued piece not started yet that a planned change replaces: it lies
  // past the change's boundary, or it is the next piece and the change does
  // not wait for its cue.
  held(lane, v) {
    const p = lane.pending;
    if (v.committed) return false;
    if (v.kind !== "stinger" && p && v.start >= p.boundary.at) return true;
    if (v.id !== lane.next || v.fresh) return false;
    return !!p && v.id !== p.boundary.item;
  }
  lead(v) {
    return v.silent ? 0 : LEAD;
  }
  playlistFadeAt(v) {
    const a = v.playlistFade;
    return Math.min(v.entryAt + a.offset - a.time, v.start) - LEAD;
  }
  prunable(lane, v) {
    if (v.id === lane.next) return false;
    const next = this.voice(lane.next);
    return !(v.id === lane.cur && next && !next.fresh);
  }
  promotable(lane) {
    const n = this.voice(lane.next);
    return !lane.cur ? (n ? this.state.time : null) : n && !this.held(lane, n) ? n.entryAt : null;
  }
  nextEventTime() {
    const s = this.state;
    let t = Infinity;
    const due = (x) => {
      if (x != null && x < t) t = x;
    };
    if (s.delayed.length) due(s.delayed[0].due);
    for (const lane of s.lanes) {
      if (lane.floating) due(s.time);
      due(this.promotable(lane));
      if (lane.pending) due(this.commitAt(lane.pending));
      for (const id of lane.items) {
        const v = this.voice(id),
          held = this.held(lane, v);
        if (!held && v.cues.length) due(v.cues[0].at);
        if (!v.committed && !held) {
          due(v.start - this.lead(v));
          if (v.playlistFade && lane.cur && lane.cur !== id) due(this.playlistFadeAt(v));
        }
        if (this.prunable(lane, v)) due(v.stopAt);
      }
    }
    return t === Infinity ? null : Math.max(t, s.time);
  }
  step(now) {
    const s = this.state;
    while (s.delayed.length && s.delayed[0].due <= now) {
      const { effect, event } = s.delayed.shift();
      this.apply([effect], { type: "delayed", event });
    }
    for (const lane of s.lanes) {
      if (lane.floating) this.place(lane, now);
      this.promoteDue(lane, now);
    }
    // Event cues, in time order across lanes. A held piece keeps its cues for
    // when it plays; dropped, they go with it.
    const due = [];
    for (const lane of s.lanes)
      for (const id of lane.items) {
        const v = this.voice(id);
        while (!this.held(lane, v) && v.cues[0] && v.cues[0].at <= now) {
          const cue = v.cues.shift();
          if (cue.at < v.stopAt) due.push({ ...cue, lane, voice: v.id });
        }
      }
    due.sort((a, b) => a.at - b.at);
    for (const cue of due) {
      this.notify("cueFired", { ...this.laneInfo(cue.lane), voice: cue.voice, event: cue.event, cueAt: cue.at });
      this.post(cue.event, cue.at, {
        type: "cue",
        lane: cue.lane.id,
        root: cue.lane.root,
        voice: cue.voice,
      });
    }
    for (const lane of s.lanes) {
      const p = lane.pending;
      if (p && now >= this.commitAt(p)) this.commitPending(lane, p);
      this.promoteDue(lane, now);
      for (const id of [...lane.items]) {
        const v = this.voice(id);
        if (!v || v.committed || this.held(lane, v)) continue;
        if (v.playlistFade && lane.cur && lane.cur !== id && now >= this.playlistFadeAt(v)) {
          this.cut(this.voice(lane.cur), v.entryAt, v.playlistFade, true);
          v.playlistFade = null;
        }
        if (now < v.start - this.lead(v)) continue;
        this.commitVoice(v, now);
      }
      // A current piece faded out before its exit cue stays current until
      // the next piece's entry cue.
      for (const id of [...lane.items]) {
        const v = this.voice(id);
        if (v && now >= v.stopAt && this.prunable(lane, v)) {
          this.removeVoice(id);
          lane.items = lane.items.filter((i) => i !== id);
          if (lane.cur === id) lane.cur = null;
        }
      }
      const active = !!(lane.cur || lane.next || lane.floating || lane.pending);
      if (!active && !lane.idle) this.notify("laneIdle", this.laneInfo(lane));
      lane.idle = !active;
    }
  }
  place(lane, now) {
    const { segment, takes } = lane.floating,
      s = this.catalog.segment(segment),
      origin = now + MARGIN;
    lane.floating = null;
    const first = this.item(lane, segment, { anchor: origin + s.entry, at: s.entry, pre: true, role: "start", takes });
    first.fresh = true;
    lane.items.push(first.id);
    lane.next = first.id;
  }
  commitVoice(v, now) {
    v.committed = true;
    if (v.silent) return;
    const soonest = now + MARGIN;
    if (v.start < soonest) {
      v.start = soonest;
      this.count("started late");
      // What a piece starting late skips is not heard, nor are its cues.
      v.cues = v.cues.filter((q) => q.at > now);
    }
  }
  promoteDue(lane, now) {
    for (let k = 0; k < 32 && this.promotable(lane) != null && now >= this.promotable(lane); k++)
      this.promote(lane);
  }
  promote(lane) {
    const n = this.voice(lane.next),
      cur = this.voice(lane.cur);
    if (cur && !n.fresh && n.kind === "segment") {
      lane.lastExits[cur.segment] = n.entryAt - cur.origin;
      if (n.playlistFade) {
        this.cut(cur, n.entryAt, n.playlistFade, true);
        n.playlistFade = null;
      }
    }
    lane.cur = n.id;
    lane.next = n.then ?? null;
    n.sync = cloneSync(this.state.sync);
    this.notify("pieceEntered", {
      ...this.laneInfo(lane),
      voice: n.id,
      segment: n.segment,
      voiceKind: n.kind,
      role: n.role,
      target: lane.target,
      steps: copy(lane.steps),
      entryAt: n.entryAt,
      transition: n.role === "transition" || n.role === "bridge",
      playlist: n.role === "playlist",
    });
    if (!lane.next) this.queueNext(lane);
  }
}
