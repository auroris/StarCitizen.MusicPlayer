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
//   { type: "postEvent", event, keep?, skipGameSync?, protect? }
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
//
// ── Non-Wwise extensions (listener features; all plain data) ──────────────
//   postEvent.keep: [groupId]      the event's group effects on these groups
//                                  are dropped (listener-chosen values stay)
//   postEvent.skipGameSync: true   its immediate state/switch/RTPC effects
//                                  are dropped (delayed ones still fire)
//   postEvent.protect: {root, target}
//                                  immediate game-sync effects that would make
//                                  `root` resolve away from `target` are dropped
//   override: syncType, overrideRoots?: [root]     on any game-sync command:
//                                  transitions this change plans use that
//                                  source sync type ("ExitMarker": leave at the
//                                  exit cue) instead of the rule's; rule fades,
//                                  bridge and entry still apply. Without
//                                  overrideRoots it applies to every lane.
//   { type: "startLane", root, target?, segment?, takes?, keepUntilEntered?,
//       keepWhileResolving?, protectOpening? }
//       Starts the lane if needed. target + segment: the lane plays `target`
//       (playlist or segment) from `segment` with `takes`, the playlist
//       continuing in order from there (Library handoff). target alone: the
//       lane is planned to that target as a game-sync change would.
//       keepUntilEntered: the lane ignores re-resolution until this first
//       piece enters, then re-resolves. keepWhileResolving: targetId: it
//       ignores re-resolution while its hierarchy still resolves to that id.
//       protectOpening: {root, target}: event cues at the first piece's start
//       act as postEvent.protect. Issue it in the same batch as the
//       postEvent that starts the lane (same `at`).
//   { type: "setLanePolicy", root, policy?, again?, hold? }
//       policy "follow" (default; Wwise: the playlist leads), "repeat" (the
//       current piece again at its exit, same takes) or "finish" (cancel any
//       pending change, drop unstarted queued pieces, let the current piece
//       play its post-exit out, then the lane stops with reason "finished").
//       Changing it re-queues a queued piece that has not started (leaving
//       "finish" after the exit cue starts the next piece MARGIN later).
//       again: true restarts an exhausted audible playlist of pieces >= 1 s
//       ("Play it again"). hold: true keeps the queued playlist piece from
//       starting or firing cues; released after its start, it starts MARGIN
//       later, part-way in ("started late").
//   { type: "defer", root, until }
//       New material may not start before `until`. With a pending transition:
//       its sync point is searched again until startAt >= until (voice ids
//       kept; transitionRetimed). Issue it at or before that plan's commitAt.
//       Otherwise the lane's first piece, if not yet committed, moves to
//       start at `until` (startRetimed) with what was queued after it; in the
//       batch that starts the lane it sets where the first piece starts.
//       A new plan replacing the pending one forgets the deferral.
//
// ── Queries (plain copies) ────────────────────────────────────────────────
//   time, gameSync(), stats(), lanes(), voices(), nextEventTime(),
//   snapshot(), restore(snapshot) (returns this), fork(), silent(segmentId),
//   audible(targetId)
//   voices(): every voice of every lane, planned and sounding:
//     [{ id, lane, root, kind: "segment"|"bridge"|"stinger",
//        role: "start"|"playlist"|"repeat"|"transition"|"bridge"|"stinger",
//        segment, takes, silent, origin, start, offset, entryAt, exitAt,
//        stopAt, endAt, points, sync, planned, held, committed }]
//     origin: where the segment's time 0 lands; offset = start - origin.
//     points: gain breakpoints [time, gain, jump]; a non-jump point ramps
//     linearly from the previous one (curves come as 16 linear pieces).
//     sync: the game sync the piece entered under (null until it enters;
//     a stinger's: when triggered). planned: part of a pending transition
//     (may still be cancelled or moved). held: must not be started yet.
//     Ids are stable across advance, snapshot and restore. start, offset
//     and takes may change until committed; points and stopAt until stopAt.
//     A voice leaves the list when dropped or after its stopAt (a current
//     piece stays until the next playlist piece enters).
//   lanes(): [{ id, root, target, steps, cur, next, floating, pending:
//     { target, sync, boundary, cue, fallback, startAt, commitAt, voices,
//       notBefore } | null, policy, again, hold, finishing, idle, audible }]
//     audible: the target has a segment with audio (silent logic lanes: false)
//
// ── Notifications [{ kind, at, ... }] (at in samples, in order) ───────────
//   laneStarted {lane, root}    laneStopped {lane, root, reason: "stop"|"finished"}
//   laneIdle {lane, root}       nothingToPlay {lane, root, target}
//   pieceEntered {lane, root, voice, segment, voiceKind, role, target, steps,
//     entryAt, transition, playlist, repeat}
//   transitionPlanned / transitionRetimed {lane, root, from, target, sync,
//     override, boundary, cue, fallback, startAt, commitAt, voices, dest,
//     bridge, notes: ["jumpMissing"|"bridgeMissing"|"entryFallback"]}
//   transitionCancelled {lane, root, target,
//     reason: "returned"|"replaced"|"finish"|"stopped"}
//   transitionCommitted {lane, root, target, boundary}
//   startRetimed {lane, root, voice, start}   finishing {lane, root, voice, stopAt}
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
const POLICIES = new Set(["follow", "repeat", "finish"]);
const PASSES = 1000;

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
      this.post(c.event, this.state.time, c, { type: "command" });
    },
    setState(c) {
      this.setGameSync({ groups: { [c.group]: c.value } }, c);
    },
    setSwitch(c) {
      this.setGameSync({ groups: { [c.group]: c.value } }, c);
    },
    setParameter(c) {
      this.setGameSync({ parameters: { [c.parameter]: c.value } }, c);
    },
    resetParameter(c) {
      this.setGameSync({ parameters: { [c.parameter]: null } }, c);
    },
    setGameSync(c) {
      this.setGameSync(c, c);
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
    startLane(c) {
      this.startLaneAt(c);
    },
    setLanePolicy(c) {
      this.setPolicy(c);
    },
    defer(c) {
      const lane = this.lane(c.root);
      if (lane) this.defer(lane, c.until);
    },
  };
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
          held: !v.planned && this.held(lane, v),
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
          notBefore: p.notBefore,
        },
        policy: lane.policy,
        again: lane.again,
        hold: lane.hold,
        finishing: lane.finishing,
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
  takes(lane, id, given) {
    if (this.catalog.silent(id)) return null;
    if (given) return { ...given };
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
      repeat: false,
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
  setGameSync({ groups = {}, parameters = {} }, options) {
    const next = cloneSync(this.state.sync);
    for (const [g, v] of Object.entries(groups))
      if (v == null || v === "") delete next.groups[g];
      else next.groups[g] = String(v);
    for (const [p, v] of Object.entries(parameters))
      if (v == null) delete next.parameters[p];
      else next.parameters[p] = Number(v);
    if (sameSync(next, this.state.sync)) return;
    this.changeSync(next, { type: "command" }, options);
  }
  post(eventId, at, options = {}, source) {
    const keep = new Set(options.keep ?? []);
    const effects = eventEffects(eventId, this.nodes).filter((e) => !(e.kind === "group" && keep.has(e.id)));
    const value = (e) => e.kind === "group" || e.kind === "parameter";
    let now = effects.filter((e) => e.delayMs <= 0 && !(options.skipGameSync && value(e)));
    const protect = options.protect;
    if (protect) {
      let sync = this.state.sync;
      now = now.filter((e) => {
        if (!value(e)) return true;
        const next = applyEffects(sync, [e], this.settings);
        if (resolve(protect.root, this.nodes, next, this.settings).target !== protect.target) return false;
        sync = next;
        return true;
      });
    }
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
  changeSync(next, source, options = {}) {
    const before = this.state.sync,
      changes = [];
    for (const [type, key] of [["group", "groups"], ["parameter", "parameters"]])
      for (const id of new Set([...Object.keys(before[key]), ...Object.keys(next[key])]))
        if (before[key][id] !== next[key][id])
          changes.push({ type, id, before: before[key][id] ?? null, after: next[key][id] ?? null });
    this.state.sync = next;
    this.notify("gameSyncChanged", { changes, source });
    this.refreshTakes();
    this.reresolve(options.override, options.overrideRoots);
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
  reresolve(override, overrideRoots) {
    for (const lane of [...this.state.lanes]) {
      const r = resolve(lane.root, this.nodes, this.state.sync, this.settings);
      if (lane.keepWhile != null) {
        if (r.target === lane.keepWhile) continue;
        lane.keepWhile = null;
      }
      if (lane.keepUntilEntered) continue;
      lane.steps = r.steps;
      if (lane.finishing) continue;
      const aim = lane.pending ? lane.pending.target : lane.target;
      if (!lane.unresolved && r.target === aim) continue;
      if (lane.pending && r.target === lane.target) {
        this.cancelPlan(lane, "returned");
        continue;
      }
      const forced = override && SYNCS.has(override) && (!overrideRoots || overrideRoots.includes(lane.root));
      this.plan(lane, r.target, forced ? override : null);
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
      policy: "follow",
      again: false,
      hold: false,
      finishing: null,
      keepUntilEntered: false,
      keepWhile: null,
      protectOpening: null,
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
  startLaneAt(c) {
    const lanes = this.state.lanes.length;
    const lane = this.lane(c.root) ?? this.startLane(c.root);
    if (!lane) return;
    if (c.target && c.segment) {
      this.cancelPlan(lane, "replaced");
      for (const id of lane.items) this.removeVoice(id);
      Object.assign(lane, { items: [], cur: null, next: null, ahead: [], unresolved: false });
      lane.target = c.target;
      lane.steps = resolve(lane.root, this.nodes, this.state.sync, this.settings).steps;
      lane.cursor = this.newCursor(lane, c.target, null, "library|" + lane.root + "|" + this.state.time + "|" + c.target, c.segment);
      const id = this.nextId(lane);
      lane.floating = this.catalog.has(id) ? { segment: id, takes: this.takes(lane, id, c.takes), notBefore: null } : null;
      if (!lane.floating) this.notify("nothingToPlay", { ...this.laneInfo(lane), target: c.target });
    } else if (c.target) this.plan(lane, c.target, null);
    if (c.keepUntilEntered) lane.keepUntilEntered = true;
    if (c.keepWhileResolving != null) lane.keepWhile = c.keepWhileResolving;
    if (c.protectOpening) lane.protectOpening = { root: c.protectOpening.root, target: c.protectOpening.target };
    if (!c.target && this.state.lanes.length !== lanes) this.reresolve();
  }
  setPolicy(c) {
    const lane = this.lane(c.root);
    if (!lane) return;
    if (c.hold !== undefined) lane.hold = !!c.hold;
    if (c.again !== undefined) lane.again = !!c.again;
    if (c.policy !== undefined && POLICIES.has(c.policy) && c.policy !== lane.policy) {
      lane.policy = c.policy;
      if (c.policy === "finish") return void this.finish(lane);
      if (lane.finishing) {
        lane.finishing = null;
        lane.next = null;
      }
      this.requeue(lane);
    } else if (c.again && !lane.next) this.queueNext(lane);
  }
  queueFirst(lane) {
    const id = this.nextId(lane);
    if (!this.catalog.has(id))
      return void this.notify("nothingToPlay", { ...this.laneInfo(lane), target: lane.target });
    lane.floating = { segment: id, takes: this.takes(lane, id), notBefore: null };
  }
  // The next piece of the playlist, its entry cue on the current one's exit
  // cue; under the "repeat" policy, the current piece again.
  queueNext(lane) {
    const cur = this.voice(lane.cur),
      now = this.state.time;
    if (!cur || lane.next || lane.target == null || cur.kind !== "segment") return;
    if (lane.finishing) return;
    if (lane.policy === "finish") return void this.finish(lane);
    let id = this.nextId(lane),
      fromCursor = id != null,
      repeat = false,
      takes;
    if (lane.policy === "repeat") {
      if (fromCursor) lane.ahead.unshift(id);
      id = cur.segment;
      fromCursor = false;
      repeat = true;
      takes = cur.takes ?? undefined;
    } else if (id == null && lane.again && this.catalog.audible(lane.target) && cur.endAt - cur.origin >= RATE) {
      lane.cursor = this.newCursor(lane, lane.target, null, "c|" + lane.root + "|" + now + "|" + lane.target + "|again");
      id = this.nextId(lane);
      fromCursor = id != null;
    }
    if (!this.catalog.has(id)) return;
    const found = this.catalog.rule(cur.segment, id);
    const a = found ? sourceRule(found.a) : PLAIN.a,
      b = found ? destinationRule(found.b) : PLAIN.b;
    if (found && found.sync !== "ExitMarker") this.count("playlist rule at exit");
    const entry = this.catalog.segment(id).entry,
      pre = b.preEntry;
    // If cur's exit cue already passed (leaving "finish" during an outro),
    // the next piece starts cleanly instead of clipping its opening.
    const anchor = cur.exitAt < now + MARGIN ? now + MARGIN + (pre ? entry : 0) : cur.exitAt;
    const next = this.item(lane, id, {
      anchor,
      at: entry,
      pre,
      role: repeat ? "repeat" : "playlist",
      takes: this.takes(lane, id, takes),
    });
    Object.assign(next, { fromCursor, repeat });
    if (this.nodes[found?.container]?.type === PLAYLIST) {
      this.fadeIn(next, anchor, b);
      next.playlistFade = a;
    } else if (!a.postExit) this.cut(cur, anchor, PLAIN.a, false);
    lane.items.push(next.id);
    lane.next = next.id;
  }
  requeue(lane) {
    const n = this.voice(lane.next);
    if (!n) return void this.queueNext(lane);
    if (n.kind !== "segment" || n.fresh || n.start <= this.state.time + MARGIN) return;
    if (n.fromCursor) lane.ahead.unshift(n.segment);
    this.drop(lane, n.id);
    this.queueNext(lane);
  }
  // Nothing follows the current piece: it plays its post-exit out, then the
  // lane ends.
  finish(lane) {
    const cur = this.voice(lane.cur),
      now = this.state.time;
    if (!cur || cur.kind !== "segment") return;
    this.cancelPlan(lane, "finish");
    const next = this.voice(lane.next);
    if (next?.fromCursor) lane.ahead.unshift(next.segment);
    for (const id of [...lane.items]) {
      const v = this.voice(id);
      if (v.kind !== "stinger" && v.start > now) this.drop(lane, id);
    }
    lane.next = null;
    if (cur.stopAt < cur.endAt) {
      cur.points = cur.points.filter(([t]) => t < cur.exitAt);
      cur.stopAt = cur.endAt;
    }
    lane.finishing = cur.id;
    this.notify("finishing", { ...this.laneInfo(lane), voice: cur.id, stopAt: cur.stopAt });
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
  plan(lane, target, override) {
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
    const p = { target, from: lane.target, at: now, notes: [], items: [], notBefore: null };
    const w = target ? this.foresee(lane, src, target) : null;
    if (target && !w.probeDest) {
      p.target = null;
      this.notify("nothingToPlay", { ...this.laneInfo(lane), target });
    }
    const found = p.target ? w.found : null;
    p.a = found ? sourceRule(found.a) : PLAIN.a;
    p.b = found ? destinationRule(found.b) : PLAIN.b;
    p.sync = SYNCS.has(p.a.sync) ? p.a.sync : "ExitMarker";
    p.override = !!override;
    if (override) p.sync = override;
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
      override: p.override,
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
  defer(lane, until) {
    if (!Number.isInteger(until)) throw TypeError("defer until must be integer samples");
    const p = lane.pending,
      cur = this.voice(lane.cur);
    if (!p && lane.floating) {
      lane.floating.notBefore = Math.max(lane.floating.notBefore ?? until, until);
      return void this.count("deferred");
    }
    if (!p && cur?.role === "start" && !cur.committed && cur.start < until) {
      const delta = until - cur.start,
        next = this.voice(lane.next);
      if (next && !next.fresh) {
        if (next.fromCursor) lane.ahead.unshift(next.segment);
        this.drop(lane, next.id);
      }
      this.dropStingers(lane, cur.id);
      for (const key of ["origin", "start", "entryAt", "exitAt", "endAt", "stopAt"]) cur[key] += delta;
      cur.points = cur.points.map(([t, g, j]) => [t + delta, g, j]);
      for (const cue of cur.cues) cue.at += delta;
      this.count("deferred");
      this.notify("startRetimed", { ...this.laneInfo(lane), voice: cur.id, start: cur.start });
      return void this.queueNext(lane);
    }
    if (!p) return;
    p.notBefore = Math.max(p.notBefore ?? until, until);
    if (p.startAt >= p.notBefore) return;
    let earliest = p.boundary.at + (p.notBefore - p.startAt);
    for (let k = 0; k < 16; k++) {
      p.boundary = this.syncPoint(lane, p, earliest);
      this.layout(lane, p);
      if (p.startAt >= p.notBefore) break;
      earliest = p.boundary.at + (p.notBefore - p.startAt);
    }
    this.count("deferred");
    this.notify("transitionRetimed", { ...this.planInfo(lane, p), reason: "deferred" });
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
  // A queued piece not started yet: it lies past a planned change, or it is
  // the next piece and is held, or a planned change replaces it.
  held(lane, v) {
    const p = lane.pending;
    if (v.committed) return false;
    if (v.kind !== "stinger" && p && v.start >= p.boundary.at) return true;
    if (v.id !== lane.next || v.fresh) return false;
    return lane.hold || (!!p && v.id !== p.boundary.item);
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
      const finishing = this.voice(lane.finishing);
      if (finishing) due(finishing.stopAt);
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
          if (cue.at < v.stopAt) due.push({ ...cue, lane, voice: v.id, protect: cue.protect });
        }
      }
    due.sort((a, b) => a.at - b.at);
    for (const cue of due) {
      this.notify("cueFired", { ...this.laneInfo(cue.lane), voice: cue.voice, event: cue.event, cueAt: cue.at });
      this.post(cue.event, cue.at, cue.protect ? { protect: cue.protect } : {}, {
        type: "cue",
        lane: cue.lane.id,
        root: cue.lane.root,
        voice: cue.voice,
      });
    }
    for (const lane of [...s.lanes]) {
      const finishing = this.voice(lane.finishing);
      if (finishing && now >= finishing.stopAt) this.stopLane(lane.root, "finished");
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
    const { segment, takes, notBefore } = lane.floating,
      s = this.catalog.segment(segment),
      origin = Math.max(now + MARGIN, notBefore ?? 0);
    lane.floating = null;
    const first = this.item(lane, segment, { anchor: origin + s.entry, at: s.entry, pre: true, role: "start", takes });
    first.fresh = true;
    if (lane.protectOpening) {
      for (const cue of first.cues) if (cue.at === first.origin) cue.protect = lane.protectOpening;
      lane.protectOpening = null;
    }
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
      // What a held-back piece skips is not heard, nor are its cues.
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
      repeat: n.role === "repeat",
    });
    if (!lane.next) this.queueNext(lane);
    if (lane.keepUntilEntered) {
      lane.keepUntilEntered = false;
      this.reresolve();
    }
  }
}
