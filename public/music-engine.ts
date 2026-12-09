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
//     settings  { stateGroups, switchGroups, parameters, ramps, names }
//               ramps: game parameter id → { type: "SlewRate" |
//               "FilteringOverTime", up, down } (Init.bnk; optional)
//     seed      uint32. Every random draw (takes, playlists, random markers)
//               uses keyed(seed, kind|lane root|time|id): it depends on where
//               in the simulation it happens, never on draws made before.
//     time      start time in samples (default 0)
//
// ── Time base ─────────────────────────────────────────────────────────────
//   Integer samples at RATE = 48000 per second; every comparison is exact.
//   Authored milliseconds are converted once (fromMs); use fromSeconds,
//   toSeconds and toMs at the edge. REVISION numbers the timing rules: it is
//   raised whenever the same commands would come out with different timing.
//   MARGIN = 2400 (50 ms): the soonest
//   anything decided now can start: a lane's first piece, and the first
//   thing a change plays. What a change plays before its sync point (the
//   source's fade-out, the new piece's pre-entry and fade-in) needs that
//   much time ahead of it: the change is made at the first sync point of
//   its rule that leaves it ("Immediate": that much later than now).
//   A voice with audio is committed its look-ahead before its start (takes
//   frozen; from then it is not dropped by a change): the longest look-ahead
//   time authored on its segment's tracks (iLookAheadTime; 100 or 400 ms in
//   the game's data, never less than MARGIN), or LEAD = 48000 (1 s) where
//   the catalog has none: LEAD is also the longest a look-ahead gets, so
//   nothing is committed earlier than that before it sounds. (LEAD is this
//   and nothing else: how far ahead a host creates its audio, or what a
//   session waits for before it plays, are theirs to say.) A pending
//   transition with audio commits the
//   longest look-ahead of its new pieces before its first new sound
//   (commitAt); silent ones commit at their start. Until then a change of
//   mind is still heard: the transition is given up or made anew. (A host
//   decodes audio further ahead than that: the schedule lists a voice long
//   before it is committed.)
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
//       lane per root), Stop ends that lane (a Stop of id "0", Stop All, ends
//       every lane) over the action's TransitionTime and fade curve, Trigger
//       fires stingers, Seek is counted ("seek skipped"), a Play of a
//       non-music object too.
//   { type: "setState", group, value }     value null clears it
//   { type: "setSwitch", group, value }    (states and switches share sync.groups)
//   { type: "setParameter", parameter, value, transitionMs?, curve?, bypass? }
//       RTPC (SetRTPCValue); value null resets to the default. transitionMs
//       moves it along `curve` (default Linear); without one it moves by the
//       parameter's authored interpolation (settings.ramps) unless bypass.
//   { type: "resetParameter", parameter, transitionMs?, curve?, bypass? }
//   { type: "setGameSync", groups?: {id: value|null},
//       parameters?: {id: number|null} }   several changes, one re-resolution
//       (parameters move by their authored interpolation)
//   { type: "postTrigger", trigger }
//   { type: "stopLane", root, transitionMs?, curve? }
//   { type: "stopAll", transitionMs?, curve? }
//   On every game-sync change each lane re-resolves its switch hierarchy: an
//   unchanged target does nothing, returning to the current target cancels a
//   pending transition, anything else plans one (replacing a pending one).
//   A switch container that does not "continue to play on Switch change"
//   (bIsContinuePlayback "0"; catalogs without the field continue) starts
//   its music again when a group of its own changes value, though it picks
//   the same target: a transition to it is planned like any other.
//   Switching to nothing (a switch branch "0") uses the rules whose
//   destination is nothing (or Any); a lane starting, or leaving nothing,
//   uses the destination side of the rules whose source is nothing (or Any):
//   fade-in, entry cue, jump and transition segment, at once. A parameter
//   that moves over time changes the switches it drives when it crosses
//   their thresholds. Lanes start only through Play actions; an exhausted
//   playlist leaves its lane idle.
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
//   audible(targetId), playlistState(targetId)
//   playlistState(id?): what a playlist had reached when a lane last played it
//     (a Step group's position, a random group's avoid-repeat history, what
//     is left of a shuffle; createPlaylist in music-logic.js), or undefined.
//     A playlist entered again goes on from there.
//   gameSync(): { groups, parameters, glides? }: parameters hold the values
//     set (targets). glides, present while any parameter is still moving:
//     { id: { from, to, start, end, curve } | { from, to, start, end,
//     filter: true } }. A curve glide goes from→to between start and end
//     along the curve (shape(curve, u) of the way there, rising or falling
//     alike); a filter glide closes 99.5% of the gap by end, exponentially
//     (to + (from - to) * 200^-u), then holds `to`. The value in force at t
//     is glideValue(glide, t), the whole sync syncAt(gameSync(), t) (wwise.js).
//   voices(): every voice of every lane, planned and sounding, then the
//     tails of stopped lanes: what was sounding when a Stop with a fade came,
//     fading out from then (their lane id names the stopped lane; they fire
//     no more event cues). Queued pieces of a stopped lane go at once.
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
//     swaps (only on a voice that has any): a switch track changing its
//     sub-track while the piece sounds, [{ track, take, at, heard, out, in }]
//     in time order: at `at` (the first point the track's own rule allows,
//     with the time its fades need before it) the track plays sub-track
//     `take`, at the piece's position; the one before fades by `out`, the
//     new one by `in` (gain breakpoints as points), `heard` is where the
//     first of that starts. Until then a newer value takes its place.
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
//   laneStarted {lane, root}    laneStopped {lane, root, reason: "stop", until}
//     until: when the last of its voices fades out (= at without a fade)
//   laneIdle {lane, root}       nothingToPlay {lane, root, target}
//   trackSwitched {lane, root, voice, track, take, switchAt}   a swap placed
//     on a sounding piece's switch track (see voices(): swaps)
//   pieceEntered {lane, root, voice, segment, voiceKind, role, target, steps,
//     entryAt, transition, playlist}
//   transitionPlanned {lane, root, from, target, sync, boundary, cue,
//     fallback, startAt, commitAt, voices, dest, bridge,
//     notes: ["jumpMissing"|"bridgeMissing"|"entryFallback"]}
//   transitionCancelled {lane, root, target, reason: "returned"|"replaced"|"stopped"}
//   transitionCommitted {lane, root, target, boundary}
//   eventPosted {event, source}   cueFired {lane, root, voice, event, cueAt}
//   gameSyncChanged {changes: [{type: "group"|"parameter", id, before, after,
//     glide?}], source}  before/after: the values set; glide: as in
//     gameSync() when the parameter moves there over time
//     source: {type: "command"} | {type: "command"|"cue", event, ...}
//     | {type: "delayed", event}; a cue source names its lane, root, voice.
//   stingerScheduled {lane, root, voice, trigger, segment, host}
//   count {what, total}   the session's `stats` counters, also in stats()
import { SWITCH, applyEffects, eventEffects, groupsOf, resolve } from "./music-logic.js";
import { NONE, followSwitches, groupValue, shape, switchTake, syncAt } from "./wwise.js";
import { Catalog, MUSIC, PLAIN, PLAYLIST, RATE, destinationRule, fade, fromMs, keyed, sourceRule } from "./music-engine-catalog.js";
import { entryPoint, syncPoint } from "./music-engine-sync.js";
import { cut, fadeIn, fadePoints, tailFade } from "./music-engine-envelope.js";
import { cloneSync, glide, glideSteps, nextSync, planChanges, sameEntries, stepGlides, syncChanged } from "./music-engine-gamesync.js";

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
// The revision of the engine's timing rules. Raise it whenever a change makes
// the same commands produce different timing (where pieces enter, cues fall,
// transitions land); saved logs record it (music-session-log.js).
export const REVISION = 2;
const SYNCS = new Set(["Immediate", "NextBeat", "NextBar", "NextGrid", "NextMarker", "NextUserMarker", "EntryMarker", "ExitMarker"]);
const PASSES = 1000;
const PREVIEW = 60 * RATE;

const copy = (x) => (x === undefined ? undefined : structuredClone(x));
const PLACINGS = 4; // tries at a sync point that leaves a change its lead
// Whether an event due at `at` (null: none pending) falls due by `now`.
const isDue = (at, now) => at != null && at <= now;
// When `item` is first heard, with a fade-in {time, offset} placed on
// `anchor`: where it starts, or where the fade does when that is later (it
// is silent until then).
function heardFrom(item, anchor, f) {
  const from = anchor + f.offset;
  return f.time > 0 && from + f.time > item.start ? Math.max(from, item.start) : item.start;
}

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
      tails: [],
      glides: {},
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
      this.setGameSync({ parameters: { [c.parameter]: c.value } }, { [c.parameter]: c });
    },
    resetParameter(c) {
      this.setGameSync({ parameters: { [c.parameter]: null } }, { [c.parameter]: c });
    },
    setGameSync(c) {
      this.setGameSync(c);
    },
    postTrigger(c) {
      this.triggerStinger(String(c.trigger));
    },
    stopLane(c) {
      this.stopLane(c.root, "stop", c);
    },
    stopAll(c) {
      for (const lane of [...this.state.lanes]) this.stopLane(lane.root, "stop", c);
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
    const entries = Object.entries(this.state.glides);
    if (!entries.length) return cloneSync(this.state.sync);
    return { ...cloneSync(this.state.sync), glides: Object.fromEntries(entries.map(([id, { steps, ...g }]) => [id, g])) };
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
    this.state.tails ??= [];
    this.state.glides ??= {};
    this.outbox = [];
    this.iterators = new Map();
    return this;
  }
  fork() {
    return new MusicEngine({ catalog: this.catalog }).restore(this.state);
  }
  voices() {
    const out = [],
      ids = this.state.lanes.flatMap((lane) => [...lane.items, ...(lane.pending?.items ?? [])]);
    for (const id of [...ids, ...this.state.tails]) {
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
        fadeOutAt: v.fadeOutAt,
        sync: copy(v.sync),
        planned: !!v.planned,
        committed: v.committed,
        ...(v.swaps && { swaps: copy(v.swaps) }),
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
  // It starts from what the playlist had reached the last time a lane played
  // it (state.playlists, kept only for playlists that reached something).
  // Reads only: what a jump counts is jumpCounts(), applied when taken.
  newCursor(lane, target, jump = null, key, first = null) {
    key ??= "c|" + lane.root + "|" + this.state.time + "|" + target;
    const states = this.state.playlists?.[target];
    return { spec: { target, jump, key, first, ...(states && { states: copy(states) }) }, count: 0 };
  }
  iterator(cursor) {
    const key = JSON.stringify(cursor.spec);
    let c = this.iterators.get(key);
    if (!c || c.count !== cursor.count) {
      c = { it: this.catalog.playlist(cursor.spec, (k) => this.rng(k)), count: 0 };
      for (; c.count < cursor.count; c.count++) c.it.next();
      if (this.iterators.size >= 128) this.iterators.delete(this.iterators.keys().next().value);
      this.iterators.set(key, c);
    }
    return c;
  }
  draw(cursor) {
    const c = this.iterator(cursor);
    c.count++;
    cursor.count++;
    return c.it.next();
  }
  // What the playlist a lane plays has reached stays with the playlist:
  // left and entered again, it goes on from there (a plan's cursor counts
  // once the lane takes it).
  keep(cursor) {
    const states = this.iterator(cursor).it.states(),
      target = cursor.spec.target,
      all = this.state.playlists;
    if (Object.keys(states).length) (this.state.playlists ??= {})[target] = states;
    else if (all && target in all) {
      delete all[target];
      if (!Object.keys(all).length) delete this.state.playlists;
    }
  }
  // One playlist's, or without a target all of them by playlist.
  playlistState(target) {
    return copy(target == null ? (this.state.playlists ?? {}) : this.state.playlists?.[target]);
  }
  nextId(lane) {
    if (lane.ahead.length) return lane.ahead.shift();
    if (!lane.cursor) return null;
    const id = this.draw(lane.cursor);
    this.keep(lane.cursor);
    return id;
  }
  // The takes a piece plays: Random tracks draw, Sequence tracks read their
  // counter, switch tracks follow the game sync. A Sequence track's counter
  // steps only when a piece is committed (stepSequences): a piece foreseen,
  // planned or queued and then given up uses no step. One queued before
  // that reads past the pieces still queued ahead of it.
  takes(lane, id) {
    if (this.catalog.silent(id)) return null;
    const segment = this.catalog.segments.get(id),
      takes = {},
      random = this.rng("t|" + lane.root + "|" + this.state.time + "|" + id);
    for (const track of segment.tracks) {
      const subs = [...new Set(track.clips.map((c) => c.trackID))];
      const type = track.trackType?.label;
      let pick = subs[0];
      if (type === "Random" && subs.length > 1) pick = subs[Math.floor(random() * subs.length)];
      if (type === "Sequence" && subs.length > 1) pick = subs[((this.state.sequences[track.id] ?? 0) + this.queuedOn(track.id)) % subs.length];
      if (pick !== undefined) takes[track.id] = pick;
    }
    return followSwitches(takes, segment, this.nodes, this.syncNow(), this.settings);
  }
  // Pieces queued on the lanes, not committed yet, that play track `track`.
  queuedOn(track) {
    let n = 0;
    for (const lane of this.state.lanes)
      for (const id of lane.items) {
        const v = this.voice(id);
        if (!v.committed && v.takes && track in v.takes) n++;
      }
    return n;
  }
  // A committed piece takes its Sequence tracks' next step: the counter is
  // what has played, whatever was foreseen before.
  stepSequences(v) {
    const seq = this.state.sequences;
    for (const track of this.catalog.segments.get(v.segment)?.tracks ?? []) {
      const subs = [...new Set(track.clips.map((c) => c.trackID))];
      if (track.trackType?.label !== "Sequence" || subs.length < 2) continue;
      const k = seq[track.id] ?? 0;
      seq[track.id] = k + 1;
      if (switchTake(this.nodes[track.id], this.syncNow(), this.settings) === undefined) v.takes = { ...v.takes, [track.id]: subs[k % subs.length] };
    }
  }
  // One scheduled instance of a segment: position `at` of the segment lands
  // on `anchor`; with `pre` the part before it plays too.
  // `early`: how long before `anchor` a piece entered part-way (not `pre`)
  // starts, as far as it has that much before the point it is entered at.
  item(lane, id, { anchor, at, pre, early = 0, kind = "segment", role, takes = null, voiceId }) {
    const s = this.catalog.segment(id),
      origin = anchor - at,
      start = pre ? origin : Math.max(origin, anchor - early);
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
  // `how`: per parameter, the transition it moves by ({transitionMs, curve,
  // bypass}); without one it moves by its authored interpolation.
  setGameSync(change, how = {}) {
    const selection = change.playlistPick;
    const lane = selection && this.lane(selection.root);
    // Kept for the plan that moves there.
    if (lane && selection.target !== lane.target) lane.playlistPick = selection;
    const next = nextSync(this.state.sync, change);
    if (syncChanged(this.state.sync, next, this.state.glides, how)) this.changeSync(next, { type: "command" }, how);
    // The newest pick wins: a transition already planned to that playlist is
    // planned again with its draws (the same draws leave it as it is).
    const p = lane && lane.playlistPick === selection ? lane.pending : null;
    if (!p || p.target !== selection.target) return;
    const draws = (x) => JSON.stringify([x?.draws ?? null, x?.jumpDraws ?? null]);
    if (draws(p.cursor?.spec) === draws(selection)) delete lane.playlistPick;
    else this.plan(lane, p.target, p.owner);
  }
  // The game sync the music follows now: parameters still moving count at
  // the value they have reached.
  syncNow() {
    const { sync, glides, time } = this.state;
    return Object.keys(glides).length ? syncAt({ ...sync, glides }, time) : sync;
  }
  // How a parameter goes from where it is now to `to`: along a transition's
  // curve, by its authored slew rate or filtering, or at once (null).
  glide(id, to, how = {}) {
    const { time: now, sync, glides } = this.state;
    return glide(id, to, how, { now, sync, glides, settings: this.settings });
  }
  // The times a glide changes a switch group it drives, then its end.
  glideSteps(id, g) {
    return glideSteps(this.catalog.thresholds(id), g);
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
      values = effects.filter((e) => e.kind === "group" || e.kind === "parameter");
    for (const e of effects)
      if (e.kind === "play") this.startLane(e.id);
      // A Stop without a target (Stop All) stops every lane.
      else if (e.kind === "stop")
        for (const root of e.id === "0" ? s.lanes.map((l) => l.root) : [e.id]) this.stopLane(root, "stop", e);
      else if (e.kind === "trigger") this.triggerStinger(e.id);
      else if (e.kind === "seek") this.count("seek skipped");
    const applied = applyEffects(s.sync, values, this.settings),
      next = { groups: applied.groups, parameters: applied.parameters },
      how = Object.fromEntries(values.filter((e) => e.kind === "parameter").map((e) => [e.id, e]));
    if (syncChanged(s.sync, next, s.glides, how)) this.changeSync(next, source, how);
    // A lane started (perhaps in place of one stopped) resolves at once.
    else if (s.lanes.some((l) => l.unresolved)) this.reresolve();
  }
  changeSync(next, source, how = {}) {
    const changes = planChanges(this.state.sync, next, this.state.glides, how, {
      now: this.state.time,
      settings: this.settings,
      thresholds: (id) => this.catalog.thresholds(id),
    });
    this.state.sync = next;
    // A later input can redirect a slider before it reaches its threshold.
    for (const lane of this.state.lanes) {
      if (lane.playlistPick && resolve(lane.root, this.nodes, next, this.settings).target !== lane.playlistPick.target)
        delete lane.playlistPick;
    }
    this.notify("gameSyncChanged", { changes, source });
    this.refreshTakes();
    this.reresolve();
  }
  // Whether a switch container on the lane's path that does not continue to
  // play on a switch change saw one of its groups change value since the
  // lane last resolved. lane.args (kept only for such containers) holds the
  // values each had then.
  restarts(lane, r, sync) {
    const args = {};
    for (const id of r.path) {
      const node = this.nodes[id];
      if (node?.type === SWITCH && node.bIsContinuePlayback === "0")
        args[id] = groupsOf(node).map((g) => groupValue(g, sync, this.settings, NONE)).join("|");
    }
    const had = lane.args ?? {},
      again = r.target != null && !lane.unresolved && Object.keys(args).some((id) => id in had && had[id] !== args[id]);
    if (Object.keys(args).length) lane.args = args;
    else delete lane.args;
    return again;
  }
  // A committed piece's switch tracks change sub-track part-way, by their
  // own rule (TransParams): a swap is placed for each whose switch no longer
  // names what it plays (or will, by a swap already heard).
  swapTakes(v, sync) {
    const now = this.state.time,
      before = v.swaps ?? [];
    let swaps = before;
    for (const track of this.catalog.segments.get(v.segment)?.tracks ?? []) {
      const node = this.nodes[track.id],
        wanted = switchTake(node, sync, this.settings);
      if (wanted === undefined) continue;
      const mine = swaps.filter((s) => s.track === track.id),
        waiting = mine.find((s) => s.heard > now);
      if (waiting?.take === wanted) continue;
      if (waiting) swaps = swaps.filter((s) => s !== waiting);
      const last = mine.findLast((s) => s !== waiting);
      if ((last ? last.take : (v.takes?.[track.id] ?? track.clips[0]?.trackID)) === wanted) continue;
      // After the swap before it has run its fades.
      const swap = this.swap(v, track.id, wanted, node.TransParams, last ? Math.max(last.in.at(-1)[0], last.out.at(-1)[0]) : now);
      if (swap) swaps = [...swaps, swap].sort((a, b) => a.at - b.at);
    }
    if (swaps === before) return;
    if (swaps.length) v.swaps = swaps;
    else delete v.swaps;
  }
  swap(v, track, take, params, after) {
    const a = fade(params?.srcFadeParams),
      b = fade(params?.destFadeParams),
      sync = params?.eSyncType?.label ?? "Immediate",
      way = { sync: SYNCS.has(sync) ? sync : "Immediate", filter: +params?.uCueFilterHash ? String(params.uCueFilterHash) : null };
    const lead = Math.max(0, a.time > 0 ? a.time - a.offset : 0, b.time > 0 ? -b.offset : 0),
      point = syncPoint(this.catalog, way, Math.max(this.state.time, after) + MARGIN + lead, [v]);
    if (point.fallback || point.at >= v.stopAt) return null;
    const B = point.at,
      out = [],
      into = [];
    fadePoints(out, a.time > 0 ? B + a.offset - a.time : B, a.time, 1, 0, a.curve, shape);
    fadePoints(into, b.time > 0 ? B + b.offset : B, b.time, 0, 1, b.curve, shape);
    this.notify("trackSwitched", { lane: v.lane, root: v.root, voice: v.id, track, take, switchAt: B });
    return { track, take, at: B, heard: Math.min(out[0][0], into[0][0]), out, in: into };
  }
  // Switch tracks follow the game sync until their piece is committed; from
  // then they change by swaps.
  refreshTakes() {
    const sync = this.syncNow(),
      move = (id, takes) => {
        if (!takes) return takes;
        const moved = followSwitches({ ...takes }, this.catalog.segments.get(id), this.nodes, sync, this.settings);
        return sameEntries(moved, takes) ? takes : moved;
      };
    for (const lane of this.state.lanes) {
      for (const id of lane.items) {
        const v = this.voice(id);
        if (!v.committed) v.takes = move(v.segment, v.takes);
        else if (v.takes && v.stopAt > this.state.time) this.swapTakes(v, sync);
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
      const f = lane.floating;
      if (f) f.takes = move(f.segment, f.takes);
      if (f?.bridge) f.bridge.takes = move(f.bridge.segment, f.bridge.takes);
    }
  }
  reresolve() {
    const sync = this.syncNow();
    for (const lane of [...this.state.lanes]) {
      const r = resolve(lane.root, this.nodes, sync, this.settings);
      lane.steps = r.steps;
      const again = this.restarts(lane, r, sync);
      const aim = lane.pending ? (lane.pending.wanted ?? lane.pending.target) : lane.target;
      if (!lane.unresolved && r.target === aim && !again) continue;
      if (lane.pending && r.target === lane.target && !again) {
        this.cancelPlan(lane, "returned");
        continue;
      }
      // Nothing sits in the switch that chose it.
      this.plan(lane, r.target, r.path.findLast((id) => this.nodes[id]?.type === SWITCH) ?? lane.root);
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
      // Where the silence the lane plays sits (rules from nothing).
      nothing: root,
    };
    this.state.lanes.push(lane);
    this.notify("laneStarted", this.laneInfo(lane));
    return lane;
  }
  // `fade` {transitionMs, curve}: what is sounding fades out from now and
  // finishes as a tail of the stopped lane; the rest goes at once.
  stopLane(root, reason, fade) {
    const lane = this.lane(root),
      now = this.state.time,
      T = fromMs(fade?.transitionMs);
    if (!lane) return;
    if (lane.pending) this.cancelPlan(lane, "stopped");
    let until = now;
    for (const id of lane.items) {
      const v = this.voice(id);
      if (T > 0 && v.committed && !v.silent && v.start <= now && v.stopAt > now) {
        Object.assign(v, { ...tailFade(v, now, T, fade.curve), cues: [], then: null });
        this.state.tails.push(id);
        until = Math.max(until, v.stopAt);
      } else this.removeVoice(id);
    }
    this.state.lanes = this.state.lanes.filter((l) => l !== lane);
    this.notify("laneStopped", { ...this.laneInfo(lane), reason, until });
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
  // The playlist pick (setGameSync's playlistPick) a move to `target` takes:
  // taken once, by the plan or start that uses it.
  takePick(lane, target) {
    const pick = lane.playlistPick?.target === target ? lane.playlistPick : null;
    if (pick) delete lane.playlistPick;
    return pick;
  }
  // What a destination rule's jump counts when the move it is part of is
  // taken (a lane starts, a planned change commits): never when only planned,
  // so a change planned again, or given up, counts nothing more.
  jumpCounts(target, b) {
    const out = [];
    if (b && b.jumpType !== "StartOfPlaylist" && b.jumpType !== "SpecificItem") out.push(b.jumpType + " jump");
    if (b?.jump) out.push(this.catalog.jumpItem(target, b.jump) ? "jump to item" : "jump target missing");
    return out;
  }
  // What a change to `target` starts if the lane leaves segment `from` (null:
  // nothing, sitting in `owner`): the rule, the first piece and its takes,
  // the transition segment. A preview: it changes no engine state (its
  // cursor is a new one, drawn from on its own) and counts nothing; `pick`
  // is the playlist pick the caller took for it (takePick).
  foresee(lane, from, target, owner, pick = null) {
    const probe = this.newCursor(lane, target);
    if (pick) probe.spec.draws = pick.draws;
    const probeFirst = this.catalog.playlist(probe.spec, (k) => this.rng(k)).next(),
      probeDest = this.catalog.has(probeFirst) ? probeFirst : null;
    const w = { probeFirst, probeDest };
    if (!probeDest) return w;
    w.found = this.catalog.rule(from, probeFirst, owner);
    const b = w.found ? destinationRule(w.found.b) : null,
      jump = b?.jump ?? null;
    w.counts = this.jumpCounts(target, b);
    w.cursor = this.newCursor(lane, target, jump);
    if (pick) Object.assign(w.cursor.spec, { draws: pick.draws, jumpDraws: pick.jumpDraws });
    w.jumpMissing = w.counts.includes("jump target missing");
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
  plan(lane, target, owner = lane.root) {
    const silence = lane.unresolved || lane.target == null,
      src = silence ? null : (this.voice(lane.cur) ?? this.voice(lane.next)),
      now = this.state.time;
    this.cancelPlan(lane, "replaced");
    lane.unresolved = false;
    if (!src) return this.start(lane, target, silence ? lane.nothing : lane.root);
    const p = { target, from: lane.target, at: now, notes: [], items: [], owner };
    const w = target ? this.foresee(lane, src.segment, target, undefined, this.takePick(lane, target)) : null;
    if (target && !w.probeDest) {
      // Re-resolving still finds what the change was planned for.
      p.wanted = target;
      p.target = null;
      this.notify("nothingToPlay", { ...this.laneInfo(lane), target });
    }
    const found = p.target ? w.found : target == null ? this.catalog.rule(src.segment, null, owner) : null;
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
    // What the change plays before its sync point (the source's fade-out,
    // the new piece's pre-entry and fade-in) cannot be played in the past:
    // the sync point is the first one that leaves it the time, which a later
    // point may need more of (a "same time" destination has more behind it).
    const soonest = now + MARGIN,
      counted = [],
      count = (what) => counted.push(what);
    for (let k = 1, earliest = soonest; ; k++) {
      counted.length = 0;
      p.boundary = this.syncPoint(lane, p, earliest);
      const heard = this.layout(lane, p, count);
      if (heard >= soonest || k === PLACINGS) break;
      earliest = soonest + p.boundary.at - heard;
    }
    for (const what of counted) this.count(what);
    lane.pending = p;
    this.notify("transitionPlanned", this.planInfo(lane, p));
  }
  // The lane plays nothing (it starts, or a switch chose nothing earlier):
  // new music starts at once, entered the way the rule from nothing says.
  // What still sounds of the music it left finishes on its own.
  start(lane, target, owner) {
    const now = this.state.time;
    for (const id of [...lane.items]) {
      const v = this.voice(id);
      if (!v.committed || v.start > now) this.drop(lane, id);
    }
    Object.assign(lane, { cur: null, next: null, floating: null, target, ahead: [], cursor: null });
    if (!target) return void this.notify("nothingToPlay", { ...this.laneInfo(lane), target });
    const w = this.foresee(lane, null, target, owner, this.takePick(lane, target));
    if (!w.probeDest) {
      lane.cursor = this.newCursor(lane, target);
      return void this.queueFirst(lane);
    }
    // Starting is taking the move at once.
    for (const what of w.counts) this.count(what);
    lane.cursor = w.cursor;
    this.keep(lane.cursor);
    lane.floating = { segment: w.dest, takes: w.takes, b: w.found ? destinationRule(w.found.b) : PLAIN.b, bridge: null };
    if (w.bridge?.segment) {
      lane.floating.bridge = w.bridge;
      this.count("transition segment");
    } else if (w.bridge) this.count("transition segment missing");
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
    return p.startAt - Math.max(0, ...p.items.map((id) => this.lead(this.voice(id))));
  }
  // The first point at or after `earliest` where the rule lets the music
  // leave: searched in the current piece, then in the one queued after it
  // (music-engine-sync.js).
  syncPoint(lane, p, earliest, candidates = [this.voice(lane.cur), this.voice(lane.next)]) {
    return syncPoint(this.catalog, p, earliest, candidates, { cur: this.voice(lane.cur), next: this.voice(lane.next) });
  }
  // Places the new pieces of a planned change around its boundary. Returns
  // when the first of it is heard: the start of the source's fade-out, or of
  // a new piece (of its fade-in, where it is silent until then).
  layout(lane, p, count = (what) => this.count(what)) {
    const B = p.boundary.at,
      ids = [...p.items];
    for (const id of ids) {
      this.dropStingers(lane, id);
      this.removeVoice(id);
    }
    p.items = [];
    const sourceStart = p.a.time > 0 ? B + p.a.offset - p.a.time : B;
    let heard = Math.min(B, sourceStart);
    p.startAt = heard;
    if (!p.target) return heard;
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
      heard = Math.min(heard, heardFrom(bridge, B, fadeIn));
      this.cut(bridge, bridge.exitAt, fadeOut, true);
      anchor = bridge.exitAt;
      p.items.push(bridge.id);
    }
    // An immediate change leaves the piece playing at the boundary: the one
    // a "same time" destination shares its position with.
    const cur = this.voice(lane.cur),
      source = this.voice(p.boundary.item) ?? (p.sync === "Immediate" && cur?.kind === "segment" ? cur : null);
    const { at, pre, mid, fallback } = this.entryPoint(lane, p.dest, p.b, {
      key: p.at,
      source: p.bridge ? null : source,
      boundary: B,
      cue: p.boundary.cue,
      count,
    });
    if (fallback && !p.notes.includes("entryFallback")) p.notes.push("entryFallback");
    // A piece entered part-way has music before that point: it starts
    // where its fade-in does.
    const early = mid && p.b.time > 0 ? Math.max(0, -p.b.offset) : 0;
    const dest = this.item(lane, p.dest, {
      anchor,
      at,
      pre,
      early,
      role: "transition",
      takes: p.destTakes,
      voiceId: ids.shift(),
    });
    dest.fresh = true;
    dest.fromCursor = true;
    this.fadeIn(dest, anchor, p.b);
    // A "same time" destination's beginning is the source's and does not
    // move with the boundary: its fade-in says when it would be heard.
    const first = mid && p.b.entry === "SameTime" ? { start: anchor - early } : dest;
    heard = Math.min(heard, heardFrom(first, anchor, p.b));
    p.items.push(dest.id);
    for (const id of p.items) this.voice(id).planned = true;
    p.startAt = Math.min(sourceStart, ...p.items.map((id) => this.voice(id).start));
    return heard;
  }
  // Where a destination is entered, per the rule's destination side
  // (music-engine-sync.js); a random cue draws from "m|root|key|dest".
  entryPoint(lane, dest, b, { key, source = null, boundary, cue = null, count = (what) => this.count(what) }) {
    return entryPoint(this.catalog, dest, b, {
      rng: (k) => this.rng(k),
      root: lane.root,
      key,
      lastExits: lane.lastExits,
      source,
      boundary,
      cue,
      count,
    });
  }
  // Fades and cuts: music-engine-envelope.js.
  fadeIn(item, anchor, params) {
    fadeIn(item, anchor, params);
  }
  // Ends an item at `B` the way the rule's source side says: a fade, a cut at
  // the sync point, or the rest of the piece after its exit cue.
  cut(item, B, params, atExit) {
    cut(item, B, params, atExit);
  }
  commitPending(lane, p) {
    const B = p.boundary.at,
      keep = p.boundary.item,
      now = this.state.time;
    const leaving = this.voice(keep ?? lane.cur);
    if (leaving) lane.lastExits[leaving.segment] = B - leaving.origin;
    // The plan's jump counts once, now it is taken (foresee counts nothing).
    if (p.target) for (const what of this.jumpCounts(p.target, p.b)) this.count(what);
    // Pieces queued but not yet sounding give way, held-back ones whose start
    // has passed included, except the one whose cue the change waits for.
    for (const id of [...lane.items]) {
      const v = this.voice(id);
      if (!v || v.kind === "stinger") continue;
      if (v.start >= B || (id !== keep && id !== lane.cur && (v.start > now || !v.committed))) this.drop(lane, id);
      else if (id === lane.cur || id === lane.next)
        this.cut(v, B, p.a, p.sync === "ExitMarker" && B === v.exitAt);
    }
    // A boundary inside the queued next piece (still queued: one the boundary
    // falls at the start of has gone): it enters at its own entry cue, and
    // the change follows it.
    const queued = keep != null && keep === lane.next;
    lane.pending = null;
    lane.target = p.target;
    if (p.target == null) lane.nothing = p.owner;
    lane.ahead = [];
    lane.cursor = p.target ? p.cursor : null;
    if (lane.cursor) this.keep(lane.cursor);
    // The plan's pieces (its transition segment, then its destination) join
    // the lane as one chain, after the queued piece when the change follows
    // it; the head of that is the lane's next piece.
    const [first = null, second] = p.items;
    if (second) this.voice(first).then = second;
    for (const id of p.items) {
      this.voice(id).planned = false;
      lane.items.push(id);
    }
    if (queued) this.voice(keep).then = first;
    lane.next = queued ? keep : first;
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
  // How long before its start a voice is committed.
  lead(v) {
    if (v.silent) return 0;
    const authored = this.catalog.segment(v.segment).lookAhead;
    return authored == null ? LEAD : Math.min(LEAD, Math.max(authored, MARGIN));
  }
  playlistFadeAt(v) {
    const a = v.playlistFade;
    return Math.min(v.entryAt + a.offset - a.time, v.start) - this.lead(v);
  }
  prunable(lane, v) {
    if (v.id === lane.next) return false;
    const next = this.voice(lane.next);
    return !(v.id === lane.cur && next && !next.fresh);
  }
  // When the next piece becomes the current one: a lane's opening piece (or
  // the transition segment before it) at once, any other at its entry cue,
  // even when what played before it has already stopped.
  promotable(lane) {
    const n = this.voice(lane.next);
    if (!n) return null;
    if (!lane.cur && (n.role === "start" || this.voice(n.then)?.role === "start")) return this.state.time;
    return this.held(lane, n) ? null : n.entryAt;
  }
  // A lane's own events and when each falls due (null: none pending): its
  // first piece placed, the next piece promoted, its planned change committed.
  laneDue(lane) {
    return {
      place: lane.floating ? this.state.time : null,
      promote: this.promotable(lane),
      commitPlan: lane.pending ? this.commitAt(lane.pending) : null,
    };
  }
  // A voice's events and when each falls due (null: none pending): its next
  // event cue, the playlist fade it starts on the current piece, its commit,
  // its removal once stopped. A held piece fires and commits nothing.
  // nextEventTime() takes the earliest of laneDue and voiceDue, step() runs
  // each when due, reading it again in its phase as earlier ones change the
  // lane: the one description keeps the two in step (runTo throws if not).
  voiceDue(lane, v) {
    const held = this.held(lane, v),
      waiting = !v.committed && !held;
    return {
      cue: !held && v.cues.length ? v.cues[0].at : null,
      fade: waiting && v.playlistFade && lane.cur && lane.cur !== v.id ? this.playlistFadeAt(v) : null,
      commit: waiting ? v.start - this.lead(v) : null,
      prune: this.prunable(lane, v) ? v.stopAt : null,
    };
  }
  nextEventTime() {
    const s = this.state;
    let t = Infinity;
    const due = (x) => {
      if (x != null && x < t) t = x;
    };
    if (s.delayed.length) due(s.delayed[0].due);
    for (const g of Object.values(s.glides)) due(g.steps[0]);
    for (const id of s.tails) due(this.voice(id).stopAt);
    for (const lane of s.lanes) {
      for (const x of Object.values(this.laneDue(lane))) due(x);
      for (const id of lane.items) for (const x of Object.values(this.voiceDue(lane, this.voice(id)))) due(x);
    }
    return t === Infinity ? null : Math.max(t, s.time);
  }
  step(now) {
    const s = this.state;
    while (s.delayed.length && s.delayed[0].due <= now) {
      const { effect, event } = s.delayed.shift();
      this.apply([effect], { type: "delayed", event });
    }
    // A moving parameter crossing a switch threshold, or arriving.
    if (stepGlides(s.glides, now)) {
      this.refreshTakes();
      this.reresolve();
    }
    for (const id of s.tails) if (now >= this.voice(id).stopAt) this.removeVoice(id);
    s.tails = s.tails.filter((id) => this.voice(id));
    for (const lane of s.lanes) {
      if (isDue(this.laneDue(lane).place, now)) this.place(lane, now);
      this.promoteDue(lane, now);
    }
    // Event cues, in time order across lanes. A held piece keeps its cues for
    // when it plays; dropped, they go with it.
    const due = [];
    for (const lane of s.lanes)
      for (const id of lane.items) {
        const v = this.voice(id);
        while (isDue(this.voiceDue(lane, v).cue, now)) {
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
      if (isDue(this.laneDue(lane).commitPlan, now)) this.commitPending(lane, lane.pending);
      this.promoteDue(lane, now);
      for (const id of [...lane.items]) {
        const v = this.voice(id);
        if (!v) continue;
        const due = this.voiceDue(lane, v);
        if (isDue(due.fade, now)) {
          this.cut(this.voice(lane.cur), v.entryAt, v.playlistFade, true);
          v.playlistFade = null;
        }
        if (isDue(due.commit, now)) this.commitVoice(v, now);
      }
      // A current piece faded out before its exit cue stays current until
      // the next piece's entry cue.
      for (const id of [...lane.items]) {
        const v = this.voice(id);
        if (v && isDue(this.voiceDue(lane, v).prune, now)) {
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
  // The first sound lands a margin from now: a transition segment first if
  // the rule has one, then the destination at its entry point.
  place(lane, now) {
    const { segment, takes, b = PLAIN.b, bridge } = lane.floating,
      soonest = now + MARGIN;
    lane.floating = null;
    let anchor = null,
      head = null;
    if (bridge) {
      const entry = this.catalog.segment(bridge.segment).entry;
      head = this.item(lane, bridge.segment, {
        anchor: soonest + (bridge.preEntry ? entry : 0),
        at: entry,
        pre: bridge.preEntry,
        kind: "bridge",
        takes: bridge.takes,
      });
      this.fadeIn(head, head.entryAt, bridge.fadeIn);
      this.cut(head, head.exitAt, bridge.fadeOut, true);
      anchor = head.exitAt;
      lane.items.push(head.id);
    }
    const { at, pre } = this.entryPoint(lane, segment, b, { key: now });
    anchor ??= soonest + (pre ? at : 0);
    const first = this.item(lane, segment, { anchor, at, pre, role: "start", takes });
    first.fresh = true;
    this.fadeIn(first, anchor, b);
    lane.items.push(first.id);
    if (head) head.then = first.id;
    lane.next = (head ?? first).id;
  }
  commitVoice(v, now) {
    v.committed = true;
    if (v.silent) return;
    this.stepSequences(v);
    const soonest = now + MARGIN;
    if (v.start < soonest) {
      v.start = soonest;
      this.count("started late");
      // What a piece starting late skips is not heard, nor are its cues.
      v.cues = v.cues.filter((q) => q.at > now);
    }
  }
  promoteDue(lane, now) {
    for (let k = 0; k < 32 && isDue(this.laneDue(lane).promote, now); k++)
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
