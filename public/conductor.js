// Music Logic playback: runs the game's interactive music the way Wwise
// would and keeps an audio log of it. Each root an event plays gets a lane:
// its switch hierarchy is resolved, its playlist runs segment after segment on
// the audio clock, its event cues fire and a change of situation moves it to
// another piece through the authored transition rule. Lanes made only of
// silent filler (CIG's logic controllers) run the same way without audio.
//
// Every piece the music lane plays becomes a log entry with a choice for what
// follows. A choice takes effect when its piece ends. Random draws are keyed
// by position in the log, so rebuilding playback at an entry (seeking,
// branching) plays the same pieces again. Time comes from `clock()`; nothing
// here sets timers, so tests drive it with tick(now) and a fake player.
import { captureScheduler, restoreScheduler } from "./controller-state.js";
import { readMusicLog, saveMusicLog } from "./music-log.js";
import { Player, transition as ruleFor } from "./engine.js";
import {
  followSwitches,
  groupValue,
  meterOf,
  parameterValue,
  shape,
  syncControls,
  syncTime,
  syncDb,
  ancestors,
} from "./wwise.js";
import {
  applyEffects,
  choices,
  completeSync,
  conditions,
  createPlaylist,
  cues,
  eventCues,
  eventEffects,
  groupName,
  initialSync,
  logicOnly,
  impliedSync,
  playlistContains,
  playlistPieces,
  setupBundles,
  resolve,
  startEvents,
  valueName,
} from "./music-logic.js";
import { spaced } from "./library.js";

const list = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const PLAYLIST = "CAkMusicRanSeqCntr",
  SEGMENT = "CAkMusicSegment",
  MUSIC = new Set(["CAkMusicSwitchCntr", PLAYLIST, SEGMENT]);
const LEAD = 1, // audio nodes are created this long before they sound
  MARGIN = 0.05, // the soonest anything new can start
  LOADING = 0.25, // extra room asked for when a piece is still loading
  SETTLE = 0.5, // a choice is committed this much before its piece must start
  LOG_SIZE = 400,
  CARRY = "carry",
  FINISH = "finish";
const num = (x) => Number(x) || 0;
const clone = (sync) => ({
  ...sync,
  groups: { ...sync?.groups },
  parameters: { ...sync?.parameters },
});
// Wwise names cues by the FNV-1 hash of their lower-case name.
export function cueHash(name) {
  let h = 2166136261;
  for (const byte of new TextEncoder().encode(String(name).toLowerCase()))
    h = (Math.imul(h, 16777619) ^ byte) >>> 0;
  return String(h);
}
// A random source of its own for every key: draws depend on where in the log
// they happen, never on how many were made before.
function keyed(seed, key) {
  let a = 2166136261 ^ seed;
  for (const ch of String(key)) a = Math.imul(a ^ ch.charCodeAt(0), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const PLAIN = {
  a: {
    transitionTime: "0",
    iFadeOffset: "0",
    eSyncType: { label: "ExitMarker" },
    bPlayPostExit: "1",
  },
  b: {
    transitionTime: "0",
    iFadeOffset: "0",
    eEntryType: { label: "EntryMarker" },
    bPlayPreEntry: "1",
  },
};
const SYNCS = new Set([
  "Immediate",
  "NextBeat",
  "NextBar",
  "NextGrid",
  "NextMarker",
  "NextUserMarker",
  "ExitMarker",
]);

// Gain breakpoints [time, gain, jump]; a non-jump point ramps from the one before.
function valueAt(points, t) {
  let value = 1;
  for (let i = 0; i < points.length; i++) {
    const [at, v, jump] = points[i];
    if (at > t) {
      if (!jump && i > 0) {
        const [a0] = points[i - 1];
        return value + ((v - value) * (t - a0)) / (at - a0 || 1);
      }
      return value;
    }
    value = v;
  }
  return value;
}
function fadePoints(points, start, seconds, from, to, curve) {
  points.push([start, from, true]);
  if (!(seconds > 0)) return points.push([start, to, true]);
  const rising = to > from;
  for (let k = 1; k <= 16; k++) {
    const t = k / 16,
      f = rising ? shape(curve, t) : 1 - shape(curve, 1 - t);
    points.push([start + seconds * t, from + (to - from) * f, false]);
  }
}
function automate(param, points, now) {
  const t0 = Math.max(now, points[0]?.[0] ?? now);
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now);
  else param.cancelScheduledValues(now);
  param.setValueAtTime(valueAt(points, t0), t0);
  for (const [t, v, jump] of points)
    if (t > t0)
      if (jump) param.setValueAtTime(v, t);
      else param.linearRampToValueAtTime(v, t);
}
function findItem(item, id) {
  if (!item) return null;
  if (item.playlistItemID === id) return item;
  for (const kid of list(
    [].concat(item.pPlayList ?? [])[0]?.AkMusicRanSeqPlaylistItem,
  )) {
    const found = findItem(kid, id);
    if (found) return found;
  }
  return null;
}

export class Conductor {
  constructor({
    player,
    nodes,
    segments,
    media,
    events = [],
    settings = {},
    clock,
    label,
    random = Math.random,
    warmBytes = 0,
    onError = (e) => console.error(e),
  }) {
    Object.assign(this, {
      player,
      nodes,
      segments,
      media,
      settings,
      random,
      onError,
    });
    // Memory allowed for audio decoded ahead for the options on offer; 0 = off.
    this.warmBytes = warmBytes;
    this.warm = { key: null, plans: new Map(), queue: [], busy: false };
    this.warm.wanted = new Set();
    this.warm.pinned = new Map();
    if (player) player.pinned = this.warm.pinned;
    this.clock = clock ?? (() => player?.ctx?.currentTime ?? 0);
    this.label = label ?? (() => "");
    this.eventNames = new Map(list(events).map((e) => [e.id, e.name]));
    this.bundles = setupBundles(events, nodes);
    this.starts = startEvents(events, nodes);
    this.startEvent = this.starts[0]?.id ?? null;
    this.mode = "auto";
    this.phase = "setup";
    this.now = 0;
    this.seed = 0;
    this.log = [];
    this.lanes = [];
    this.delayed = [];
    this.entries = [];
    this.index = -1;
    this.pendingSeek = null;
    this.busy = null;
    this.renderToken = 0;
    this.transitioning = false;
    this.transportGen = 0;
    this.force = null;
    this.uid = 0;
    this.stats = {};
    this.memo = { silent: new Map(), audible: new Map(), logic: new Map() };
    this.sequences = new Map();
    this.chosen = { groups: {}, parameters: {} };
    this.startRoots = new Map(this.starts.map(({ id }) => {
      const effects = eventEffects(id, nodes);
      return [id, [...new Set(effects.filter((e) => e.kind === "play" &&
        MUSIC.has(nodes[e.id]?.type)).map((e) => e.id))]];
    }));
    this.setupRoots();
  }

  // ── Setup ──────────────────────────────────────────────────────────────
  setupRoots() {
    this.roots = this.startRoots.get(this.startEvent) ?? [];
    this.musicRoot = this.roots.find((r) => !this.logic(r)) ?? null;
    this.baseline = this.startEvent
      ? initialSync(
          this.startEvent,
          this.nodes,
          this.segments,
          this.media,
          this.settings,
        )
      : { groups: {}, parameters: {} };
    this.sync = this.setupSync();
    this.player.sync = this.sync;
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
    const filled = completeSync(
      this.musicRoot,
      this.nodes,
      sync,
      this.settings,
    );
    return keep.every(([g, v]) => (filled.groups[g] ?? "") === (v ?? ""))
      ? filled
      : sync;
  }
  logic(id) {
    if (!this.memo.logic.has(id))
      this.memo.logic.set(
        id,
        logicOnly(id, this.nodes, this.segments, this.media),
      );
    return this.memo.logic.get(id);
  }
  silent(segment) {
    const memo = this.memo.silent;
    if (!memo.has(segment.id))
      memo.set(
        segment.id,
        segment.tracks.every((t) =>
          t.clips.every(
            (c) =>
              c.sourceID === "0" ||
              !this.media[c.sourceID] ||
              this.media[c.sourceID].silent,
          ),
        ),
      );
    return memo.get(segment.id);
  }
  audible(target) {
    const memo = this.memo.audible;
    if (!memo.has(target)) {
      const seen = new Set(),
        walk = (id) => {
          if (seen.has(id)) return false;
          seen.add(id);
          const segment = this.segments.get(id);
          if (segment) return !this.silent(segment);
          return (this.nodes[id]?.children ?? []).some(walk);
        };
      memo.set(target, walk(target));
    }
    return memo.get(target);
  }
  rng(key) {
    return keyed(this.seed, key);
  }

  setStartEvent(id) {
    if (id === this.startEvent) return;
    this.reset();
    this.startEvent = id;
    this.chosen = { groups: {}, parameters: {} };
    this.setupRoots();
  }
  setDecisionMode(mode) {
    if (mode !== "auto" && mode !== "wait") return;
    this.mode = mode;
    for (const e of this.entries.slice(Math.max(0, this.index)))
      if (!e.picked && !e.locked) e.selected = this.defaultOf(e);
    if (this.phase === "playing") this.safely(() => this.requeue(this.music()));
  }
  setCondition(group, value) {
    const next = clone(this.sync);
    if (value) {
      next.groups[group] = value;
    } else {
      delete next.groups[group];
    }
    const changed = this.complete(next, [[group, value || undefined]]);
    if (!this.prepareEdit(changed)) return;
    if (value) this.chosen.groups[group] = value;
    else delete this.chosen.groups[group];
    this.recordChange("You set", group, "group", changed);
    this.changeSync(changed, null);
    this.checkpoint();
  }
  setParameter(id, value, gesture) {
    const next = clone(this.sync);
    if (value == null) {
      delete next.parameters[id];
    } else {
      next.parameters[id] = Number(value);
    }
    // A switch explicitly set by a Library handoff yields to its live driver.
    for (const group of Object.keys(next.groups)) {
      if (this.settings.switchGroups?.[group]?.parameter === id) {
        delete next.groups[group];
      }
    }
    if (!this.prepareEdit(next)) return;
    if (value == null) delete this.chosen.parameters[id];
    else this.chosen.parameters[id] = Number(value);
    for (const group of Object.keys(this.chosen.groups))
      if (this.settings.switchGroups?.[group]?.parameter === id) delete this.chosen.groups[group];
    this.recordChange("You set", id, "parameter", next, gesture);
    this.changeSync(next, null);
    this.checkpoint();
  }
  stateAt(entry, seconds) {
    const point = entry.changes?.findLast((p) => p.at <= seconds);
    return clone(point?.sync ?? entry.record.sync);
  }
  prepareEdit(next) {
    if (JSON.stringify(next) === JSON.stringify(this.sync)) return false;
    const { index, seconds } = this.at();
    const e = this.entries[index];
    if (!e) return true;
    if (this.phase !== "playing") this.pendingSeek = { index, seconds };
    if (this.replay || this.pendingSeek || index < this.entries.length - 1) {
      this.entries.length = index + 1;
      e.controller = e.controller?.filter((point) => point.at <= seconds);
      this.checkpointKey = null;
      e.changes = e.changes?.filter((p) => p.at <= seconds);
      e.history = e.history?.filter((p) => p.at <= seconds);
      const checkpoint = e.controller?.at(-1);
      const pending = checkpoint?.state.lanes.find((l) => l.root === this.musicRoot)?.pending;
      for (const p of e.history ?? []) {
        if (p === e.history[pending?.historyIndex]) continue;
        if (p.when > seconds && !p.text.endsWith("(cancelled)")) p.text += " (cancelled)";
      }
      if (e.picked && (e.pickedAt ?? Infinity) > seconds) {
        e.picked = false;
        e.selected = this.defaultOf(e);
      }
      delete e.endPos;
      delete e.after;
      this.finishedAt = null;
      e.heardTo = seconds;
      this.replay = null;
    }
    if (e.selected === FINISH && e.repeats) this.pick(index, CARRY);
    return true;
  }
  kindOf(group) {
    return this.settings?.stateGroups?.[group] ? "state" : "switch";
  }

  // ── Transport ──────────────────────────────────────────────────────────
  libraryStart(segmentId, sync) {
    const segment = this.segments.get(segmentId);
    if (!segment || !this.nodes[segmentId] || this.silent(segment)) return null;
    const implied = impliedSync(segmentId, this.nodes, sync, this.settings);
    for (const [event, roots] of this.startRoots) {
      const root = roots.find((id) => !this.logic(id));
      if (!root) continue;
      for (const state of [sync, implied]) {
        const route = resolve(root, this.nodes, state, this.settings);
        if (route.target === segmentId || playlistContains(this.nodes[route.target], segmentId))
          return { event, segmentId, ...route };
      }
    }
    return null;
  }
  // A Library selection can start partway up a controller's intensity ladder.
  // Compare the opening events of the stages in this same switch container.
  alignController(lane, musicTarget) {
    const input = resolve(lane.root, this.nodes, this.sync, this.settings);
    const openingState = (target) => {
      const id = this.cursor(target).next();
      if (!this.segments.has(id)) return null;
      let sync = this.sync;
      for (const cue of eventCues(this.segments.get(id))) {
        if (cue.atMs !== 0) break;
        const effects = eventEffects(cue.eventId, this.nodes).filter((e) => !e.delayMs);
        sync = applyEffects(sync, effects, this.settings);
      }
      return sync;
    };
    const matches = (sync) => sync &&
      resolve(this.musicRoot, this.nodes, sync, this.settings).target === musicTarget;
    if (!input.target || matches(openingState(input.target))) return;
    const parent = input.steps.at(-1)?.container;
    for (const target of this.nodes[parent]?.children ?? []) {
      if (![PLAYLIST, SEGMENT].includes(this.nodes[target]?.type)) continue;
      const state = openingState(target);
      if (state === this.sync || !matches(state)) continue;
      // Stay in the selected stage until the controller inputs request a
      // different target. No switch override masks later parameter changes.
      lane.initialInput = input.target;
      this.plan(lane, target);
      return;
    }
    lane.protectOpening = musicTarget;
  }
  async begin(start) {
    if (start) {
      this.reset();
      // Supersedes a start still activating (reset leaves setup alone).
      this.transportGen++;
      this.transitioning = false;
      this.startEvent = start.event;
      this.chosen = clone(start.sync);
      this.setupRoots();
      this.sync = clone(start.sync);
    }
    if (this.phase !== "setup" || !this.startEvent || this.transitioning)
      return;
    this.transitioning = true;
    const gen = ++this.transportGen;
    try {
      await this.player.activate?.();
      if (gen !== this.transportGen || this.phase !== "setup") return;
      const now = this.clock();
      this.now = now;
      this.seed = Math.floor(this.random() * 4294967296) >>> 0;
      this.phase = "playing";
      this.started = now;
      this.log = [];
      this.entries = [];
      this.index = -1;
      this.pendingSeek = null;
      this.delayed = [];
      this.lanes = [];
      this.sequences = new Map();
      this.player.settings = this.settings;
      this.player.sync = this.sync;
      this.note("event", "Started: " + this.eventLabel(this.startEvent));
      if (start) {
        this.startLane(this.musicRoot);
        const lane = this.music();
        lane.target = start.target;
        lane.steps = start.steps;
        lane.cursor = this.rebuild({
          target: start.target, key: "library|" + start.target, firstSegment: start.segmentId,
        });
        const segment = this.segments.get(lane.cursor.next());
        lane.floating = { segment, load: this.load(segment, start.takes) };
        lane.libraryStart = true;
      }
      this.post(this.startEvent, now, start ? {} : this.chosen.groups, !!start);
      if (start) {
        for (const lane of this.lanes)
          if (lane.logic) this.alignController(lane, start.target);
      }
      this.reresolve();
      this.tick(now);
    } finally {
      if (gen === this.transportGen) this.transitioning = false;
    }
  }
  async playPause() {
    if (this.phase === "setup") return this.begin();
    if (this.phase === "playing") return this.pause();
    if (this.transitioning) return;
    if (this.phase === "paused") {
      this.transitioning = true;
      const gen = ++this.transportGen;
      try {
        if (this.player.ctx) await this.player.ctx.resume?.();
        else await this.player.activate?.();
        if (gen !== this.transportGen || this.phase !== "paused") return;
        if (this.pendingSeek) {
          const { index, seconds } = this.pendingSeek;
          return this.resume(index, seconds);
        }
        this.phase = "playing";
        return this.tick();
      } finally {
        if (gen === this.transportGen) this.transitioning = false;
      }
    }
    if (this.phase === "stopped") {
      this.transitioning = true;
      const gen = ++this.transportGen;
      try {
        await this.player.activate?.();
        if (gen !== this.transportGen || this.phase !== "stopped") return;
        const at = this.pendingSeek ?? {
          index: Math.max(0, this.index),
          seconds: 0,
        };
        return this.resume(at.index, at.seconds);
      } finally {
        if (gen === this.transportGen) this.transitioning = false;
      }
    }
  }
  async pause() {
    if (this.phase !== "playing" && !this.transitioning) return;
    const gen = ++this.transportGen;
    this.transitioning = true;
    if (this.phase === "playing") this.phase = "paused";
    try {
      await this.player.ctx?.suspend?.();
    } finally {
      if (gen === this.transportGen) this.transitioning = false;
    }
  }
  stop() {
    if (this.phase === "setup") return;
    this.transportGen++;
    this.transitioning = false;
    const at = this.pendingSeek ?? {
      index: Math.max(0, this.index),
      seconds: 0,
    };
    this.halt();
    Promise.resolve(this.player.ctx?.resume?.()).catch(() => {});
    this.phase = "stopped";
    this.finishedAt = null;
    this.pendingSeek = { index: at.index, seconds: 0 };
  }
  // Clears the log back to the situation the listener set.
  reset() {
    if (this.phase === "setup") return;
    this.transportGen++;
    this.transitioning = false;
    this.halt();
    Promise.resolve(this.player.ctx?.resume?.()).catch(() => {});
    this.entries = [];
    this.index = -1;
    this.pendingSeek = null;
    this.finishedAt = null;
    this.phase = "setup";
    this.sync = this.setupSync();
    this.player.sync = this.sync;
  }
  checkpoint() {
    const e = this.entries[this.index];
    if (this.phase !== "playing" || this.replay || !e || this.music()?.cur?.entryRef !== e) return;
    const key = JSON.stringify([e.id, e.locked, e.applied, this.delayed,
      ...this.lanes.map((l) => [l.root, l.target, l.cur?.uid, l.next?.uid, l.finish?.uid,
        l.cursor?.count, l.ahead, l.pending?.target, l.pending?.boundary.at,
        l.pending?.items.map((i) => i.uid), l.floating?.segment.id,
        l.items.map((i) => [i.uid, i.cues.length, i.stopAt, i.load.takes])])]);
    if (key === this.checkpointKey) return;
    this.checkpointKey = key;
    const at = this.at().seconds;
    const points = e.controller ??= [];
    const point = { at, state: structuredClone(captureScheduler(this, e)) };
    if (points.at(-1)?.at === at) points[points.length - 1] = point;
    else points.push(point);
  }
  saveLog() {
    this.checkpoint();    return saveMusicLog(this);
  }
  loadLog(text) {
    const saved = readMusicLog(text, this);
    this.transportGen++;
    this.transitioning = false;
    this.halt();
    this.startEvent = saved.startEvent;
    this.chosen = saved.chosen;
    this.memo = { silent: new Map(), audible: new Map(), logic: new Map() };
    this.setupRoots();
    this.mode = saved.mode;
    this.seed = saved.seed;
    this.entries = saved.entries;
    this.uid += this.entries.length;
    this.index = 0;
    this.finishedAt = null;
    this.pendingSeek = { index: 0, seconds: 0 };
    this.phase = "paused";
    this.started = this.now = this.clock();
    this.log = [];
    this.sync = this.stateAt(this.entries[0], 0);
    this.player.settings = this.settings;
    this.player.sync = this.sync;
  }
  seek(index, seconds = 0) {
    const e = this.entries[index];
    if (!e) return;
    seconds = Math.min(Math.max(0, Number(seconds) || 0), e.duration);
    if (this.phase === "playing") this.resume(index, seconds);
    else if (this.phase !== "setup") {
      this.pendingSeek = { index, seconds };
      this.sync = this.stateAt(e, seconds);
    }
  }
  halt(preserveHistory = false) {
    this.replay = null;
    this.resumingAt = null;
    for (const lane of this.lanes) {
      if (!preserveHistory) this.cancelPlan(lane);
      for (const item of lane.items) this.endVoice(item);
    }
    this.player.stop?.();
    this.lanes = [];
    this.delayed = [];
    this.forget();
  }
  // Rebuilds playback at an entry from what was recorded when it started:
  // the game state, sequence counters, the music's target and playlist
  // position. Older logs have no scheduler checkpoint and rebuild the lanes.
  resume(index, seconds = 0) {
    const e = this.entries[index];
    if (!e) return;
    this.safely(() => {
      this.halt(true);
      const r = e.record;
      this.now = this.clock();
      this.phase = "playing";
      this.pendingSeek = null;
      this.finishedAt = null;
      this.index = index - 1;
      this.sync = this.stateAt(e, seconds);
      // Past what was heard of the last entry nothing is recorded to replay;
      // delayed changes due by then must apply as they fire.
      this.replay = (e.heardTo == null && !e.changes) ||
        (index === this.entries.length - 1 && seconds >= (e.heardTo ?? 0))
        ? null : { entry: e, from: seconds };
      this.resumingAt = { index, seconds };
      this.player.sync = this.sync;
      const checkpoint = e.controller?.findLast((point) => point.at <= seconds);
      if (checkpoint) {
        this.index = index;
        this.resumingAt = null;
        restoreScheduler(this, checkpoint.state, e, this.now + MARGIN - seconds, seconds, ruleFor, PLAIN);
        // A paused edit can replace Finish after this checkpoint was captured.
        const lane = this.music();
        if (lane?.finish && e.selected === CARRY) {
          lane.finish = null;
          e.applied = false;
          this.queueNext(lane);
        }
        this.reresolve();
        this.step(this.now);
        return;
      }
      this.sequences = new Map(r.sequences);
      for (const root of this.roots) this.startLane(root);
      const lane = this.music();
      if (lane) {
        Object.assign(lane, {
          target: r.target,
          steps: r.steps,
          cursor: r.cursor && this.rebuild(r.cursor.spec, r.cursor.count),
          ahead: [...r.ahead],
        });
        const segment = this.segments.get(e.segmentId);
        lane.floating = {
          segment,
          load: this.load(segment, r.takes),
          at: seconds,
          resume: index,
        };
      }
      if (lane) {
        for (const controller of this.lanes)
          if (controller.logic) this.alignController(controller, r.target);
      }
      this.note("event", "Playing from " + e.name);
      this.reresolve();
      this.step(this.now);
    });
  }

  // ── Events and situation changes ───────────────────────────────────────
  eventLabel(id) {
    const name = this.eventNames.get(id);
    return name ? spaced(name) : "Game event";
  }
  effectText(e) {
    if (e.kind === "group")
      return (
        groupName(e.id, this.settings) +
        " → " +
        valueName(e.value, e.id, this.settings)
      );
    if (e.kind === "parameter")
      return groupName(e.id, this.settings) + " changes";
    return e.kind;
  }
  // `keep` holds group values the listener set; the event does not undo them.
  post(eventId, at, keep = {}, keepInitialSync = false, keepTarget) {
    const effects = eventEffects(eventId, this.nodes).filter(
      (e) => !(e.kind === "group" && e.id in keep),
    );
    let now = effects.filter((e) => e.delayMs <= 0 &&
      !(keepInitialSync && (e.kind === "group" || e.kind === "parameter")));
    if (keepTarget) {
      let sync = this.sync;
      now = now.filter((effect) => {
        if (effect.kind !== "group" && effect.kind !== "parameter") return true;
        const next = applyEffects(sync, [effect], this.settings);
        if (resolve(this.musicRoot, this.nodes, next, this.settings).target !== keepTarget) return false;
        sync = next;
        return true;
      });
    }
    for (const e of effects)
      if (e.delayMs > 0)
        this.delayed.push({
          due: at + e.delayMs / 1000,
          effect: e,
          source: this.eventLabel(eventId),
        });
    this.delayed.sort((a, b) => a.due - b.due);
    this.apply(now, this.eventLabel(eventId));
  }
  apply(effects, source = "Game") {
    const values = effects.filter(
      (e) => !this.replay && (e.kind === "group" || e.kind === "parameter"),
    );
    const lanes = this.lanes.length;
    for (const e of effects)
      if (e.kind === "play") this.startLane(e.id);
      else if (e.kind === "stop") this.stopLane(e.id);
      else if (e.kind === "trigger") this.triggerStinger(e.id);
      else if (e.kind === "seek") {
        this.count(e.kind + " skipped");
        this.note(
          "event",
          "Seek not played",
        );
      }
    const next = applyEffects(this.sync, values, this.settings);
    for (const [id, kind] of new Map(values.map((e) => [e.id, e.kind])))
      this.recordChange(source, id, kind, next);
    const changed = values.filter(
      (e) => e.kind === "group" && this.sync.groups[e.id] !== e.value,
    );
    for (const e of changed) this.note(this.kindOf(e.id), this.effectText(e));
    if (JSON.stringify(next) !== JSON.stringify(this.sync))
      this.changeSync(next, null);
    else if (this.lanes.length !== lanes && this.phase === "playing")
      this.reresolve();
  }
  changeSync(next, entry) {
    const { index, seconds } = this.at();
    const e = this.entries[index];
    if (e && !this.replay && JSON.stringify(this.sync) !== JSON.stringify(next)) {
      const points = e.changes ??= [];
      const point = { at: seconds, sync: clone(next) };
      if (points.at(-1)?.at === seconds) points[points.length - 1] = point;
      else points.push(point);
    }
    this.sync = next;
    if (this.phase !== "playing") {
      this.player.sync = next;
      return;
    }
    if (entry) {
      this.note(entry.kind, entry.text);
      this.historyLine(entry.text);
    }
    this.safely(() => {
      this.player.gameSync(next);
      this.refreshTakes();
      this.reresolve();
    });
  }
  // Keeps a fault in one step from reaching the page or stopping the clock.
  safely(fn) {
    try {
      fn();
    } catch (e) {
      const text = "Something went wrong: " + (e?.message ?? e);
      if (this.log.at(-1)?.text !== text) this.note("event", text);
      this.onError?.(e);
    }
  }
  startLane(root) {
    if (this.lanes.some((l) => l.root === root)) return;
    if (!MUSIC.has(this.nodes[root]?.type))
      return this.count("non-music play skipped");
    this.lanes.push({
      root,
      logic: this.logic(root),
      target: undefined,
      steps: [],
      items: [],
      cur: null,
      next: null,
      pending: null,
      floating: null,
      cursor: null,
      ahead: [],
      lastExits: new Map(),
      stingerUntil: new Map(),
    });
  }
  stopLane(root) {
    const lane = this.lanes.find((l) => l.root === root);
    if (!lane) return;
    for (const item of lane.items) this.endVoice(item);
    this.lanes = this.lanes.filter((l) => l !== lane);
    this.note("transition", this.laneName(lane) + " stopped");
  }
  music() {
    return this.lanes.find((l) => l.root === this.musicRoot) ?? null;
  }
  triggerStinger(trigger) {
    for (const lane of this.lanes) {
      if (!lane.cur || this.now < (lane.stingerUntil.get(trigger) ?? -Infinity)) continue;
      const hosts = [lane.cur, lane.pending?.items.at(-1) ?? lane.next];
      for (const host of hosts) {
        if (!host) break;
        const rule = ancestors(host.segment.id, this.nodes)
          .flatMap(id => list(this.nodes[id].pStingers?.CAkStinger))
          .find(s => s.TriggerID === trigger);
        const segment = this.segments.get(rule?.SegmentID);
        if (!segment) {
          if (+rule?.SegmentID) this.count("stinger segment missing");
          break;
        }
        const entry = cues(segment).entry / 1000;
        const earliest = Math.max(host.entryAt, this.now + MARGIN + entry);
        const point = this.syncPoint(lane, {
          sync: rule.SyncPlayAt?.label ?? "Immediate",
          filter: +rule.uCueFilterHash ? rule.uCueFilterHash : null,
        }, earliest, [host]);
        const limit = host === lane.cur && lane.pending
          ? Math.min(host.exitAt, lane.pending.boundary.at) : host.exitAt;
        if (!point.fallback && point.at <= Math.min(limit, host.stopAt)) {
          const item = this.item(lane, segment, { anchor: point.at, at: entry,
            pre: true, kind: "stinger", load: this.load(segment) });
          item.entryRef = this.entries[this.index];
          item.host = host;
          // Replaying the trigger replaces its original export record.
          const relativeMs = Math.round((item.origin - (item.entryRef?.anchor ?? 0)) * 1000);
          item.recordKey = ["stinger", lane.root, trigger, relativeMs].join("|");
          item.sync = clone(this.sync);
          lane.items.push(item);
          if (+rule.DontRepeatTime > 0)
            lane.stingerUntil.set(trigger, point.at + num(rule.DontRepeatTime) / 1000);
          this.snap(item);
          break;
        }
        if (!+rule.numSegmentLookAhead) break;
      }
    }
  }
  reresolve() {
    for (const lane of this.lanes) {
      const r = resolve(lane.root, this.nodes, this.sync, this.settings);
      if (lane.initialInput != null) {
        if (r.target === lane.initialInput) continue;
        delete lane.initialInput;
      }
      if (lane.libraryStart) continue;
      lane.steps = r.steps;
      // A lane restarting at a logged entry plays that piece first.
      if (lane.floating?.resume != null || lane.finish) continue;
      const aim = lane.pending ? lane.pending.target : lane.target;
      if (r.target === aim) continue;
      if (lane.pending && r.target === lane.target) {
        this.cancelPlan(lane);
        this.note("transition", this.laneName(lane) + ": change called off");
        continue;
      }
      this.plan(lane, r.target);
    }
  }
  refreshTakes() {
    for (const lane of this.lanes) {
      const loads = [
        ...lane.items.filter((i) => !i.committed).map((i) => [i, i.load]),
        ...(lane.pending?.items ?? []).map((i) => [i, i.load]),
        ...(lane.floating ? [[lane.floating, lane.floating.load]] : []),
      ];
      for (const [item, load] of loads) {
        if (!load?.takes) continue;
        const moved = followSwitches(
          { ...load.takes },
          item.segment,
          this.nodes,
          this.sync,
          this.settings,
        );
        if (JSON.stringify(moved) === JSON.stringify(load.takes)) continue;
        item.load = this.load(item.segment, moved);
        // A change that waits for audio lays its pieces out again from these.
        const p = lane.pending;
        if (p?.items.includes(item))
          if (item.kind === "bridge") p.bridge.load = item.load;
          else p.destLoad = item.load;
      }
    }
  }

  // ── Pieces ─────────────────────────────────────────────────────────────
  // The takes a piece plays as entry `at` of the log. `peek` looks ahead
  // without using up a sequence track's turn.
  takes(segment, sync = this.sync, peek = false, at = this.index + 1) {
    const takes = {},
      random = this.rng("t|" + at + "|" + segment.id);
    for (const track of segment.tracks) {
      const subs = [...new Set(track.clips.map((c) => c.trackID))];
      const type = track.trackType?.label;
      let pick = subs[0];
      if (type === "Random" && subs.length > 1)
        pick = subs[Math.floor(random() * subs.length)];
      if (type === "Sequence" && subs.length > 1) {
        const k = this.sequences.get(track.id) ?? 0;
        if (!peek) this.sequences.set(track.id, k + 1);
        pick = subs[k % subs.length];
      }
      if (pick !== undefined) takes[track.id] = pick;
    }
    return followSwitches(takes, segment, this.nodes, sync, this.settings);
  }
  load(segment, takes) {
    const l = {
      segment,
      virtual: this.silent(segment),
      done: false,
      prepared: null,
      takes: null,
    };
    if (l.virtual) {
      l.done = true;
      return l;
    }
    l.takes = takes ?? this.takes(segment);
    const fail = (e) => {
      l.virtual = true;
      l.done = true;
      l.failed = String(e?.message ?? e);
      this.note(
        "segment",
        "Could not load the audio for " +
          this.segmentName(segment) +
          "; it plays silently",
      );
    };
    try {
      const r = this.player.prepare(segment, l.takes);
      if (r && typeof r.then === "function")
        r.then((p) => {
          l.prepared = p;
          l.done = true;
        }, fail);
      else {
        l.prepared = r;
        l.done = true;
      }
    } catch (e) {
      fail(e);
    }
    return l;
  }
  // One scheduled instance of a segment. `at` is the position in the segment
  // (seconds) that lands on `anchor`; with `pre` the part before it plays too.
  // `from` starts it later than that, at an absolute time.
  item(lane, segment, { anchor, at, pre, kind = "segment", load, from }) {
    const c = cues(segment),
      entry = c.entry / 1000,
      exit = c.exit / 1000,
      length = num(segment.durationMs) / 1000;
    const origin = anchor - at,
      start = from ?? (pre ? origin : anchor);
    return {
      uid: ++this.uid,
      lane,
      kind,
      segment,
      load,
      origin,
      start,
      offset: start - origin,
      entry,
      exit,
      length,
      entryAt: anchor,
      barAt: origin + entry,
      exitAt: origin + exit,
      endAt: origin + length,
      stopAt: origin + length,
      points: [[start, 1, true]],
      cues: eventCues(segment)
        .map((q) => ({ at: origin + q.atMs / 1000, eventId: q.eventId }))
        .filter((q) => q.at >= start - 1e-6),
      marks: c.custom.map((m) => ({ ...m, at: origin + m.atMs / 1000 })),
      committed: false,
      voice: null,
    };
  }
  // A playlist position that can be rebuilt: the random source is keyed by
  // the log entry the playlist starts at, and the count says how far it got.
  cursor(target, jumpId, key) {
    key ??= "c|" + (this.index + 1) + "|" + target;
    return this.rebuild({ target, jump: jumpId ?? null, key }, 0, true);
  }
  rebuild(spec, count = 0, counted = false) {
    const { target, jump, key } = spec;
    let inner;
    if (this.nodes[target]?.type === SEGMENT) {
      let done = false;
      inner = { next: () => (done ? null : ((done = true), target)) };
    } else {
      const main = createPlaylist(target, this.nodes, this.rng(key), spec.firstSegment);
      inner = main;
      if (jump) {
        const root = list(
          [].concat(this.nodes[target]?.pPlayList ?? [])[0]
            ?.AkMusicRanSeqPlaylistItem,
        )[0];
        const item = findItem(root, jump);
        if (counted) this.count(item ? "jump to item" : "jump target missing");
        if (item) {
          const sub = createPlaylist(
            "jump",
            {
              jump: {
                type: PLAYLIST,
                pPlayList: [{ AkMusicRanSeqPlaylistItem: item }],
              },
            },
            this.rng(key + "|jump"),
          );
          inner = { next: () => sub.next() ?? main.next() };
        }
      }
    }
    const c = {
      spec,
      count: 0,
      next() {
        c.count++;
        return inner.next();
      },
    };
    for (let k = 0; k < count; k++) c.next();
    return c;
  }
  nextId(lane) {
    return lane.ahead.length
      ? lane.ahead.shift()
      : (lane.cursor?.next() ?? null);
  }
  queueFirst(lane) {
    const id = this.nextId(lane),
      segment = id && this.segments.get(id);
    if (!segment) {
      this.note("segment", this.laneName(lane) + ": nothing to play here");
      return;
    }
    lane.floating = { segment, load: this.load(segment) };
  }
  // The next piece of the playlist, its entry cue on the current one's exit
  // cue. In the music lane with nothing chosen yet in "wait" mode, the
  // current piece again.
  queueNext(lane) {
    const cur = lane.cur;
    if (!cur || lane.next || lane.target == null || cur.kind !== "segment")
      return;
    if (lane.finish) return;
    let id = this.nextId(lane),
      fromCursor = id != null,
      repeat = false,
      takes;
    if (lane === this.music()) {
      const e = this.entries[this.index],
        peek = id;
      if (e && e.selected == null) {
        if (fromCursor) lane.ahead.unshift(id);
        id = cur.segment.id;
        fromCursor = false;
        repeat = true;
        takes = cur.load.takes ?? undefined;
      } else if (id == null && this.audible(lane.target) && cur.length >= 1) {
        // Keeps the music going; a silent or click-length stopper just ends.
        lane.cursor = this.cursor(
          lane.target,
          null,
          "c|" + (this.index + 1) + "|" + lane.target + "|again",
        );
        id = this.nextId(lane);
        fromCursor = id != null;
      }
      if (e) {
        e.options[0].label =
          peek == null
            ? this.audible(lane.target) && cur.length >= 1
              ? "Play it again"
              : "Carry on"
            : peek === cur.segment.id
              ? "Play it again"
              : "Carry on · " + this.segmentName(this.segments.get(peek));
        e.repeats = e.options[0].label === "Play it again";
        if (!e.picked && !e.locked) e.selected = this.defaultOf(e);
      }
    }
    const segment = id && this.segments.get(id);
    if (!segment) return;
    const found = ruleFor(cur.segment.id, id, this.nodes);
    const a = found?.a ?? PLAIN.a,
      b = found?.b ?? PLAIN.b;
    if (found && found.sync !== "ExitMarker")
      this.count("playlist rule at exit");
    const c = cues(segment),
      entry = c.entry / 1000,
      pre = +(b.bPlayPreEntry ?? 1);
    // If cur's exit cue already passed (e.g. leaving Finish during an outro),
    // start the next piece cleanly from now instead of clipping its opening.
    const anchor =
      cur.exitAt < this.now + MARGIN
        ? this.now + MARGIN + (pre ? entry : 0)
        : cur.exitAt;
    const next = this.item(lane, segment, {
      anchor,
      at: entry,
      pre,
      load: this.load(segment, takes),
    });
    Object.assign(next, { fromCursor, repeat });
    if (this.nodes[found?.container]?.type === PLAYLIST) {
      this.fadeIn(next, anchor, b);
      next.playlistFade = a;
    } else if (!+(a.bPlayPostExit ?? 1)) this.cut(cur, anchor, PLAIN.a, false);
    lane.items.push(next);
    lane.next = next;
  }
  requeue(lane) {
    const n = lane?.next;
    if (!n || n.kind !== "segment" || n.fresh || n.start <= this.now + MARGIN)
      return;
    if (n.fromCursor) {
      lane.ahead.unshift(n.segment.id);
    }
    this.drop(lane, n);
    this.queueNext(lane);
  }

  // ── Decoding ahead ─────────────────────────────────────────────────────
  // What a change to `target` would start if the music left `src` now: the
  // rule, the first piece and its takes. With keyed random sources this is
  // the same answer plan() works out, so the audio decoded ahead is exactly
  // the audio that plays.
  foresee(src, target, sync = this.sync, peek = false) {
    const stats = { ...this.stats };
    const probeFirst = this.cursor(target).next(),
      probeDest = (probeFirst && this.segments.get(probeFirst)) || null;
    const w = { src: src.segment.id, probeFirst, probeDest };
    if (!probeDest) return w;
    w.found = ruleFor(src.segment.id, probeFirst, this.nodes);
    w.jump = +w.found?.b.uJumpToID ? w.found.b.uJumpToID : null;
    const missing = this.stats["jump target missing"];
    w.cursor = this.cursor(target, w.jump);
    w.jumpMissing = this.stats["jump target missing"] !== missing;
    w.firstId = w.cursor.next();
    w.dest = this.segments.get(w.firstId) ?? probeDest;
    w.takes = this.silent(w.dest) ? null : this.takes(w.dest, sync, peek);
    if (+w.found?.rule?.AllocTransObjectFlag) {
      const obj = w.found.rule.AkMusicTransitionObject,
        segment = obj && this.segments.get(obj.segmentID);
      w.bridge = segment
        ? {
            segment,
            obj,
            takes: this.silent(segment)
              ? null
              : this.takes(segment, sync, peek),
          }
        : {};
    }
    if (peek) this.stats = stats;
    return w;
  }
  // plan()'s answer; counted as decoded ahead when the same one was warmed.
  foreseen(lane, src, target) {
    const w = this.foresee(src, target);
    const warmed = lane === this.music() ? this.warm.plans.get(target) : null;
    if (warmed?.src === src.segment.id && warmed.firstId === w.firstId) {
      this.warm.plans.delete(target);
      this.count("decoded ahead");
    }
    return w;
  }
  // The recordings a piece needs for the given takes, with their decoded size.
  recordings(segment, takes) {
    const found = new Map(),
      rate = this.player?.ctx?.sampleRate ?? 48000;
    for (const track of segment?.tracks ?? []) {
      const sub = takes?.[track.id] ?? track.clips[0]?.trackID;
      for (const clip of track.clips) {
        const info = this.media[clip.sourceID],
          path = clip.audio || info?.audio;
        if (clip.trackID !== sub || !path || info?.silent) continue;
        found.set(
          path,
          num(info?.durationSeconds) * rate * (num(info?.channels) || 2) * 4,
        );
      }
    }
    return found;
  }
  // True while something due to play soon is still loading: it goes first.
  loading() {
    return this.lanes.some(
      (lane) =>
        (lane.floating && !lane.floating.load.done) ||
        (lane.next && !lane.next.load.done) ||
        lane.pending?.items?.some((i) => !i.load.done),
    );
  }
  forget() {
    this.warm.key = null;
    this.warm.plans = new Map();
    this.warm.queue = [];
    this.warm.wanted = new Set();
    this.warm.pinned.clear();
  }
  // Decodes the first piece of every option the current entry offers, so a
  // choice is heard at its moment instead of after a loading pause. One
  // recording at a time, in the order the options are shown, and only up to
  // the memory allowance; anything beyond it loads when chosen.
  prewarm() {
    const warm = this.warm,
      src = this.music()?.cur;
    if (!this.warmBytes || typeof this.player?.buffer !== "function") return;
    if (!src || src.kind !== "segment") return;
    const key =
      this.index + "|" + src.segment.id + "|" + JSON.stringify(this.sync);
    if (warm.key !== key) {
      const plans = new Map(),
        wanted = new Map();
      let total = 0;
      for (const option of this.entries[this.index]?.choices.values() ?? []) {
        if (plans.has(option.target)) continue;
        const sync = clone(this.sync);
        for (const [group, value] of option.changes) sync.groups[group] = value;
        const w = this.foresee(src, option.target, sync, true);
        if (!w.dest) continue;
        const needs = new Map([
          ...this.recordings(w.dest, w.takes),
          ...this.recordings(w.bridge?.segment, w.bridge?.takes),
        ]);
        let extra = 0;
        for (const [path, bytes] of needs)
          if (!wanted.has(path)) extra += bytes;
        if (total + extra > this.warmBytes) continue;
        total += extra;
        plans.set(option.target, w);
        for (const [path, bytes] of needs) wanted.set(path, bytes);
      }
      warm.key = key;
      warm.plans = plans;
      warm.wanted = new Set(wanted.keys());
      warm.queue = [...wanted.keys()].filter((path) => !warm.pinned.has(path));
      for (const path of [...warm.pinned.keys()])
        if (!wanted.has(path)) warm.pinned.delete(path);
    }
    if (warm.busy || !warm.queue.length || this.loading()) return;
    const path = warm.queue.shift();
    warm.busy = true;
    let request;
    try {
      request = Promise.resolve(this.player.buffer(path));
    } catch (e) {
      request = Promise.reject(e);
    }
    request
      .then(
        (buffer) => {
          if (warm.wanted.has(path)) warm.pinned.set(path, buffer);
        },
        () => {},
      )
      .then(() => {
        warm.busy = false;
      });
  }

  // ── Transitions ────────────────────────────────────────────────────────
  plan(lane, target) {
    const src = lane.cur ?? lane.next,
      name = target ? this.label(target) || "another piece" : "silence";
    this.cancelPlan(lane);
    if (!src) {
      for (const item of lane.items) this.endVoice(item);
      lane.items = [];
      lane.floating = null;
      lane.target = target;
      lane.ahead = [];
      if (!target) {
        if (!lane.logic)
          this.note(
            "segment",
            this.laneName(lane) + ": nothing to play for this situation",
          );
        return;
      }
      lane.cursor = this.cursor(target);
      this.queueFirst(lane);
      return;
    }
    const p = { target, name, notes: [] };
    const w = target ? this.foreseen(lane, src, target) : null;
    if (target && !w.probeDest) {
      p.target = null;
      p.name = "silence";
      this.note(
        "transition",
        this.laneName(lane) + ": the new piece has nothing to play",
      );
    }
    const found = p.target ? w.found : null;
    p.rule = found?.rule ?? null;
    p.a = found?.a ?? PLAIN.a;
    p.b = found?.b ?? PLAIN.b;
    p.sync = p.a.eSyncType?.label ?? "ExitMarker";
    if (!SYNCS.has(p.sync)) p.sync = "ExitMarker";
    // A listener's choice is heard when the piece ends; the rule still
    // decides fades, transition piece and where the new piece enters.
    if (this.force && lane === this.music()) p.sync = this.force;
    p.filter = +p.a.uCueFilterHash ? p.a.uCueFilterHash : null;
    if (p.target && !found) this.count("no rule");
    if (p.target) {
      if (w.jumpMissing) p.notes.push("starts at the top of its playlist");
      p.cursor = w.cursor;
      p.firstId = w.firstId;
      p.ruleSource = w.src;
      p.ruleDest = w.probeFirst;
      p.dest = w.dest;
      p.destLoad = this.load(p.dest, w.takes);
      if (w.bridge?.segment) {
        const { segment, obj, takes } = w.bridge;
        p.bridge = { segment, obj, load: this.load(segment, takes) };
        this.count("transition segment");
      } else if (w.bridge) {
        p.notes.push("transition piece missing");
        this.count("transition segment missing");
      }
    }
    p.boundary = this.syncPoint(lane, p, this.now + MARGIN);
    this.layout(lane, p);
    lane.pending = p;
    if (lane === this.music()) {
      p.history = this.historyLine("");
      // The entry the line went to; a transition piece playing has none.
      p.historyOrigin = this.entries[this.at().index]?.anchor;
      this.describeBoundary(p);
    }
    this.note(
      "transition",
      this.laneName(lane) +
        " → " +
        p.name +
        " (" +
        p.sync +
        ")" +
        (p.notes.length ? " · " + p.notes.join(", ") : ""),
    );
  }
  // The first point at or after `earliest` where the rule lets the music
  // leave: searched in the current piece, then in the one queued after it.
  syncPoint(lane, p, earliest, candidates = [lane.cur, lane.next]) {
    if (p.sync === "Immediate") return { at: earliest };
    for (const item of candidates) {
      if (!item || item.kind === "bridge") continue;
      const lo = Math.max(earliest, item.entryAt),
        hi = Math.min(item.exitAt, item.stopAt);
      if (lo > hi + 1e-6) continue;
      let at = null,
        cue = null;
      if (["NextBeat", "NextBar", "NextGrid"].includes(p.sync))
        at = syncTime(
          p.sync,
          item.barAt,
          meterOf(item.segment.id, this.nodes),
          lo,
        );
      else if (p.sync === "NextMarker")
        at = [item.barAt, item.exitAt, ...item.marks.map((m) => m.at)]
          .filter((t) => t >= lo - 1e-6)
          .sort((x, y) => x - y)[0];
      else if (p.sync === "EntryMarker")
        at = item.barAt >= lo - 1e-6 ? item.barAt : null;
      else if (p.sync === "NextUserMarker") {
        cue = item.marks.find(
          (m) =>
            m.at >= lo - 1e-6 && (!p.filter || cueHash(m.name) === p.filter),
        );
        at = cue?.at;
      } else at = item.exitAt >= lo - 1e-6 ? item.exitAt : null;
      if (at != null && at <= hi + 1e-6) return { at, item, cue };
    }
    const last = lane.next?.kind === "segment" ? lane.next : lane.cur;
    if (last && Math.min(last.exitAt, last.stopAt) >= earliest)
      return {
        at: Math.min(last.exitAt, last.stopAt),
        item: last,
        fallback: true,
      };
    return { at: earliest, fallback: true };
  }
  // Places the new pieces for a planned change around its boundary.
  layout(lane, p) {
    const B = p.boundary.at;
    for (const old of p.items ?? []) this.dropStingers(lane, old);
    p.items = [];
    const fade = num(p.a.transitionTime) / 1000;
    const sourceStart = fade > 0 ? B + num(p.a.iFadeOffset) / 1000 - fade : B;
    if (!p.target) return void (p.startAt = Math.min(B, sourceStart));
    let anchor = B;
    if (p.bridge) {
      const { segment, obj, load } = p.bridge,
        c = cues(segment);
      const bridge = this.item(lane, segment, {
        anchor: B,
        at: c.entry / 1000,
        pre: +obj.bPlayPreEntry,
        kind: "bridge",
        load,
      });
      this.fadeIn(bridge, B, obj.fadeInParams);
      this.cut(
        bridge,
        bridge.exitAt,
        { ...obj.fadeOutParams, bPlayPostExit: obj.bPlayPostExit },
        true,
      );
      anchor = bridge.exitAt;
      p.items.push(bridge);
    }
    const c = cues(p.dest),
      type = p.b.eEntryType?.label ?? "EntryMarker",
      exit = c.exit / 1000;
    let at = c.entry / 1000,
      pre = +p.b.bPlayPreEntry;
    const custom = c.custom.filter((m) => m.atMs / 1000 < exit);
    const source = p.boundary.item;
    if (+p.b.bDestMatchSourceCueName && p.boundary.cue) {
      const same = custom.find((m) => m.name === p.boundary.cue.name);
      if (same) ((at = same.atMs / 1000), (pre = 0));
    } else if (type === "LastExitTime") {
      const position = lane.lastExits.get(p.dest.id);
      if (position != null && position >= 0 && position < exit) {
        at = position;
        pre = 0;
      }
    } else if (type === "SameTime" && source && !p.bridge) {
      const position = B - source.origin;
      if (position < exit) ((at = position), (pre = 0));
      else this.count("same time past exit");
    } else if (type === "RandomMarker" || type === "RandomUserMarker") {
      const filter = +p.b.uCueFilterHash ? p.b.uCueFilterHash : null;
      const options = [
        ...(type === "RandomMarker" ? [{ atMs: c.entry }] : []),
        ...custom.filter((m) => !filter || cueHash(m.name) === filter),
      ];
      if (options.length) {
        const random = this.rng("m|" + (this.index + 1) + "|" + p.dest.id);
        at = options[Math.floor(random() * options.length)].atMs / 1000;
        pre = 0;
      } else this.count("random marker missing");
    } else if (type !== "EntryMarker") {
      p.notes.push("starts at its entry cue");
      this.count(type + " entry");
    }
    const dest = this.item(lane, p.dest, { anchor, at, pre, load: p.destLoad });
    dest.fresh = true;
    dest.fromCursor = true;
    this.fadeIn(dest, anchor, p.b);
    p.items.push(dest);
    p.startAt = Math.min(sourceStart, ...p.items.map((i) => i.start));
  }
  fadeIn(item, anchor, params) {
    const T = num(params?.transitionTime) / 1000;
    if (!(T > 0)) return;
    const from = anchor + num(params.iFadeOffset) / 1000;
    if (from + T <= item.start) return;
    const s = Math.max(from, item.start),
      g = (s - from) / T;
    item.points = [[item.start, 0, true]];
    fadePoints(item.points, s, from + T - s, g, 1, params.eFadeCurve?.label);
  }
  // Ends an item at `B` the way the rule's source side says: a fade, a cut at
  // the sync point, or the rest of the piece after its exit cue.
  cut(item, B, params, atExit) {
    const T = num(params.transitionTime) / 1000,
      off = num(params.iFadeOffset) / 1000;
    let stop;
    const keep = (t) => item.points.filter(([at]) => at < t);
    if (T > 0) {
      // A source offset places the end of the fade relative to the sync point.
      const end = B + off, from = end - T;
      stop = Math.min(item.endAt, end);
      if (from >= item.stopAt) return;
      item.fadeOutAt = from;
      const points = keep(from);
      fadePoints(
        points,
        from,
        T,
        valueAt(item.points, from),
        0,
        params.eFadeCurve?.label,
      );
      item.points = points;
    } else {
      stop = +params.bPlayPostExit && atExit ? item.endAt : B;
      if (stop >= item.stopAt) return;
      item.points = [...keep(stop), [stop, 0, true]];
    }
    item.stopAt = Math.max(item.start, Math.min(item.stopAt, stop));
    if (item.voice) automate(item.voice.master.gain, item.points, this.now);
    this.snap(item);
  }
  commitPending(lane, p) {
    const B = p.boundary.at,
      keep = p.boundary.item;
    const leaving = keep ?? lane.cur;
    if (leaving) lane.lastExits.set(leaving.segment.id, B - leaving.origin);
    // Pieces queued but not yet sounding give way, held-back ones whose start
    // has passed included, except the one whose cue the change waits for.
    for (const item of [...lane.items])
      if (item.kind === "stinger") continue;
      else if (
        item.start >= B - 1e-6 ||
        (item !== keep && item !== lane.cur && (item.start > this.now || !item.committed))
      )
        this.drop(lane, item);
      else if (item === lane.cur || item === lane.next)
        this.cut(
          item,
          B,
          p.a,
          p.sync === "ExitMarker" && Math.abs(B - item.exitAt) < 0.005,
        );
    lane.next = null;
    lane.pending = null;
    lane.target = p.target;
    lane.ahead = [];
    if (!p.target) {
      lane.cursor = null;
      return;
    }
    lane.cursor = p.cursor;
    const [first, second] = p.items;
    if (second) first.then = second;
    lane.items.push(...p.items);
    lane.next = first;
  }
  drop(lane, item) {
    this.endVoice(item);
    lane.items = lane.items.filter((i) => i !== item);
    if (lane.next === item) lane.next = null;
    // A current piece promoted before it sounds can still give way.
    if (lane.cur === item) lane.cur = null;
    for (const i of lane.items) if (i.then === item) i.then = null;
    this.dropStingers(lane, item);
  }
  // Stingers placed on a piece that will not play go with it; one already
  // sounding finishes.
  dropStingers(lane, host) {
    for (const i of lane.items)
      if (i.host === host && (!i.committed || i.start > this.now)) this.drop(lane, i);
  }
  endVoice(item) {
    if (item.voice) this.player.end(item.voice);
    item.voice = null;
  }

  // ── The clock ──────────────────────────────────────────────────────────
  // Safe with a clock that does not move: everything waits for its time.
  tick(now = this.clock()) {
    this.now = now;
    if (this.phase !== "playing") return;
    this.safely(() => {
      const { index, seconds } = this.at();
      const entry = this.entries[index];
      if (entry && this.replay?.entry === entry) {
        const point = entry.changes?.findLast((p) => p.at > this.replay.from && p.at <= seconds);
        if (point) this.changeSync(clone(point.sync), null);
        this.replay.from = seconds;
        if (index === this.entries.length - 1 && seconds >= (entry.heardTo ?? 0))
          this.replay = null;
      }
      if (entry && !this.replay) entry.heardTo = Math.max(entry.heardTo ?? 0, seconds);
      this.step(now);
      this.checkpoint();
    });
  }
  step(now) {
    while (this.delayed[0]?.due <= now + 1e-9) {
      const { effect, source } = this.delayed.shift();
      this.note("event", source + " (later): " + this.effectText(effect));
      this.apply([effect], source);
    }
    for (const lane of this.lanes) {
      if (lane.floating?.load.done) {
        const { segment, load, at, resume } = lane.floating,
          c = cues(segment),
          entry = c.entry / 1000;
        lane.floating = null;
        const first =
          at == null
            ? this.item(lane, segment, {
                anchor: now + MARGIN + entry,
                at: entry,
                pre: true,
                load,
              })
            : this.item(lane, segment, {
                anchor: now + MARGIN - at + entry,
                at: entry,
                pre: true,
                load,
                from: now + MARGIN,
              });
        first.fresh = true;
        if (resume != null) first.resume = resume;
        if (lane.protectOpening) {
          for (const cue of first.cues)
            if (cue.at === first.origin) cue.keepTarget = lane.protectOpening;
          delete lane.protectOpening;
        }
        lane.items.push(first);
        lane.next = first;
      }
      this.promoteDue(lane, now);
    }
    // Event cues, in time order across lanes. A held-back piece keeps its
    // cues for when it plays; dropped, they go with it.
    const due = [];
    for (const lane of this.lanes)
      for (const item of lane.items)
        while (!this.held(lane, item) && item.cues[0] && item.cues[0].at <= now + 1e-9) {
          const cue = item.cues.shift();
          if (cue.at < item.stopAt) due.push(cue);
        }
    due.sort((a, b) => a.at - b.at);
    for (const cue of due) {
      this.note("event", this.eventLabel(cue.eventId));
      this.post(cue.eventId, cue.at, {}, false, cue.keepTarget);
    }
    this.settle(now);
    const music = this.music();
    if (music?.finish && now >= music.finish.stopAt)
      return this.finished(music);
    for (const lane of this.lanes) {
      const p = lane.pending;
      if (p) {
        const ready = p.items.every((i) => i.load.done),
          virtual = p.items.every((i) => i.load.virtual);
        if (now >= p.startAt - (virtual ? 0 : LEAD)) {
          if (ready) this.commitPending(lane, p);
          else if (now >= p.startAt - MARGIN) {
            p.boundary = this.syncPoint(lane, p, now + MARGIN + LOADING);
            this.describeBoundary(p);
            this.layout(lane, p);
            this.count("waited for audio");
          }
        }
      }
      this.promoteDue(lane, now);
      for (const item of lane.items) {
        if (item.committed || this.held(lane, item)) continue;
        const virtual = item.load.virtual;
        if (item.playlistFade && lane.cur && lane.cur !== item) {
          const a = item.playlistFade;
          const start = item.entryAt + (num(a.iFadeOffset) - num(a.transitionTime)) / 1000;
          if (now >= Math.min(start, item.start) - LEAD) {
            this.cut(lane.cur, item.entryAt, a, true);
            delete item.playlistFade;
          }
        }
        if (now < item.start - (virtual ? 0 : LEAD)) continue;
        if (virtual) item.committed = true;
        else if (item.load.done) this.commitItem(item, now);
      }
      // A current piece faded out before its exit cue stays current until
      // the next piece's entry cue.
      for (const item of [...lane.items])
        if (
          now >= item.stopAt + 0.1 &&
          item !== lane.next &&
          !(item === lane.cur && lane.next && !lane.next.fresh)
        ) {
          this.endVoice(item);
          lane.items = lane.items.filter((i) => i !== item);
          if (lane.cur === item) lane.cur = null;
        }
    }
    this.prewarm();
  }
  // A queued piece not started yet: it lies past a planned change, or it is
  // the next piece and a pending choice or a planned change replaces it
  // before it would be heard.
  held(lane, item) {
    const p = lane.pending;
    if (item.committed) return false;
    if (item.kind !== "stinger" && p && item.start >= p.boundary.at - 1e-6) return true;
    if (item !== lane.next || item.fresh) return false;
    return (lane === this.music() && this.awaiting()) || (!!p && item !== p.boundary.item);
  }
  commitItem(item, now) {
    item.committed = true;
    let start = item.start,
      offset = item.offset;
    const soonest = now + MARGIN;
    if (start < soonest) {
      offset += soonest - start;
      start = soonest;
      this.count("started late");
      // What a held-back piece skips is not heard, nor are its cues.
      item.cues = item.cues.filter((q) => q.at > now + 1e-9);
    }
    if (start >= item.stopAt - 0.01) return;
    try {
      item.voice = this.player.schedule(
        item.load.prepared,
        start,
        offset,
        0,
        {},
      );
      automate(item.voice.master.gain, item.points, now);
    } catch (e) {
      item.voice = null;
      this.note(
        "segment",
        "Could not play " + this.segmentName(item.segment) + ": " + e.message,
      );
    }
  }
  // Bounded: a run of zero-length pieces must not spin forever.
  promoteDue(lane, now) {
    for (
      let k = 0;
      k < 32 && lane.next && (now >= lane.next.entryAt - 1e-6 || !lane.cur);
      k++
    )
      this.promote(lane);
  }
  promote(lane) {
    const n = lane.next;
    if (lane.cur && !n.fresh && n.kind === "segment") {
      lane.lastExits.set(lane.cur.segment.id, n.entryAt - lane.cur.origin);
      if (n.playlistFade) {
        this.cut(lane.cur, n.entryAt, n.playlistFade, true);
        delete n.playlistFade;
      }
    }
    lane.cur = n;
    lane.next = n.then ?? null;
    n.sync = clone(this.sync);
    if (lane === this.music()) {
      if (n.kind === "bridge") lane.bridge = n;
      else this.enter(lane, n);
    } else if (n.fresh)
      this.note("transition", "Game logic · " + this.segmentName(n.segment));
    if (!lane.next) this.queueNext(lane);
    if (lane.libraryStart || n.resume != null) {
      lane.libraryStart = false;
      this.reresolve();
    }
  }

  // ── The log ────────────────────────────────────────────────────────────
  // A music piece starts: it is a new entry, the entry already logged at this
  // place when the same piece comes round again, or (held in "wait" mode)
  // another play of the current one.
  enter(lane, n) {
    const prev = this.entries[this.index];
    if (n.repeat && prev) {
      prev.holding = true;
      prev.locked = false;
      prev.applied = false;
      n.entryRef = prev;
      n.recordKey = "again" + n.uid;
      this.snap(n);
      return;
    }
    const index = n.resume ?? this.index + 1;
    if (n.resume != null) this.resumingAt = null;
    let e = this.entries[index];
    const same = e && e.segmentId === n.segment.id && e.target === lane.target;
    if (this.replay && n.resume == null) {
      this.replay = same ? { entry: e, from: -1 } : null;
      if (same) {
        this.sync = clone(e.record.sync);
        this.player.gameSync(this.sync);
      }
    }
    if (n.resume == null && !same) {
      this.entries.length = index;
      e = this.newEntry(lane, n, index);
      this.entries.push(e);
    } else this.entries.length = Math.max(this.entries.length, index + 1);
    if (prev && prev !== e && n.resume == null && lane.afterFinish != null) {
      e.gap = lane.afterFinish;
      prev.locked = true;
    } else if (prev && prev !== e && n.resume == null) {
      prev.endPos = Math.min(
        prev.duration,
        Math.max(0, n.entryAt - prev.anchor),
      );
      prev.layers = this.layersOf(prev.main);
      prev.holding = false;
      prev.locked = true;
      if (index === this.index + 1) e.gap = n.origin - prev.anchor;
    }
    lane.afterFinish = null;
    this.index = index;
    const old = e.records?.get("main");
    if (n.resume != null) {
      // Keeps what was recorded before the place playback restarted from.
      e.records = new Map(
        [...(e.records ?? [])].filter(([k]) => !k.startsWith("again")),
      );
      if (old) n.base = { offset: old.offset, points: old.points };
    } else e.records = new Map();
    e.anchor = n.origin;
    e.main = n;
    e.holding = false;
    e.locked = false;
    e.applied = false;
    e.lead = null;
    e.before = null;
    if (!e.picked) e.selected = this.defaultOf(e);
    if (!e.record) e.record = {
      sync: clone(this.sync),
      sequences: [...this.sequences],
      target: lane.target,
      steps: lane.steps,
      cursor: lane.cursor
        ? { spec: lane.cursor.spec, count: lane.cursor.count }
        : null,
      ahead: [...lane.ahead],
      takes: n.load.takes,
    };
    n.entryRef = e;
    n.recordKey = "main";
    this.snap(n);
    if (lane.bridge && n.fresh && n.resume == null) {
      lane.bridge.entryRef = e;
      lane.bridge.recordKey = "bridge";
      this.snap(lane.bridge);
    }
    lane.bridge = null;
    this.note(
      n.fresh ? "transition" : "segment",
      (same && n.resume == null ? "Again as logged: " : "Now: ") + e.name,
    );
  }
  newEntry(lane, n, index) {
    const shortlist = this.shortlist(index, n.segment.id);
    const name = this.trackName(lane.target, n.segment);
    return {
      id: "e" + ++this.uid,
      index,
      segmentId: n.segment.id,
      target: lane.target,
      name,
      path: this.pathOf(lane),
      duration: n.length,
      entry: n.entry,
      exit: n.exit,
      gap: 0,
      choices: new Map(shortlist.map((c) => [c.id, c])),
      options: [
        { id: CARRY, label: "Carry on", detail: "" },
        // What follows the exit cue is an outro: the listener can let it end.
        ...(n.length - n.exit >= 1
          ? [{ id: FINISH, label: "Finish", detail: "" }]
          : []),
        ...shortlist.map((c) => ({
          id: c.id,
          label: c.groupName + ": " + c.label,
          status: c.historyLabel,
          detail: [this.label(c.target), c.historyLabel,
            ...c.changes.slice(1).map(([g, v]) =>
              groupName(g, this.settings) + ": " + valueName(v, g, this.settings)),
          ].filter(Boolean).join(" · "),
        })),
      ],
      selected: null,
      picked: false,
    };
  }
  // Left alone, the music goes where the game's playlist leads. Only when
  // that would repeat the same piece does an outro win: the piece finishes,
  // which costs little since any other pick afterwards carries straight on.
  defaultOf(e) {
    if (this.mode !== "auto") return null;
    return e.repeats && e.options.some((o) => o.id === FINISH) ? FINISH : CARRY;
  }
  // True while the playing entry has an alternative chosen that is not yet
  // committed: the piece the playlist queued after it must not start.
  awaiting() {
    const e = this.entries[this.index];
    return !!e && e.selected != null && e.selected !== CARRY && !e.applied;
  }
  // When the playing entry's choice must be committed so the new piece's
  // pre-entry is not clipped: its entry lead plus node lead plus a margin,
  // and at least two seconds before the exit cue.
  commitAt(e, cur) {
    const key = e.selected + "|" + cur.uid;
    if (e.lead?.key !== key || e.lead.sync !== this.sync) {
      let pre = 0;
      let destination = null;
      const choice = e.choices.get(e.selected),
        lane = this.music();
      if (choice) {
        const sync = clone(this.sync);
        for (const [g, v] of choice.changes) sync.groups[g] = v;
        const target = resolve(
          this.musicRoot,
          this.nodes,
          sync,
          this.settings,
        ).target;
        const w = target ? this.foresee(cur, target, sync, true) : null;
        destination = { target, segment: w?.dest };
        if (w?.bridge?.segment)
          pre = +w.bridge.obj.bPlayPreEntry
            ? cues(w.bridge.segment).entry / 1000
            : 0;
        else if (w?.dest)
          pre = +(w.found?.b.bPlayPreEntry ?? 1)
            ? cues(w.dest).entry / 1000
            : 0;
      } else if (lane?.next) pre = lane.next.entryAt - lane.next.start;
      e.lead = { key, sync: this.sync, destination, value: Math.max(2, pre + LEAD + SETTLE) };
    }
    return Math.max(cur.entryAt, cur.exitAt - e.lead.value);
  }
  // Commits the playing entry's choice at its commit point.
  settle(now) {
    const lane = this.music(),
      cur = lane?.cur,
      e = this.entries[this.index];
    if (!e || !cur || cur.entryRef !== e || cur.kind !== "segment") return;
    if (e.selected == null || e.locked || now < this.commitAt(e, cur)) return;
    e.locked = true;
    if (this.awaiting()) this.applyChoice(e);
  }
  applyChoice(e) {
    if (e.selected === FINISH) return this.finishAt(e);
    const choice = e.choices.get(e.selected),
      lane = this.music();
    if (!choice || !lane) return;
    e.applied = true;
    e.before ??= clone(this.sync);
    const before = lane.target;
    const next = clone(this.sync);
    for (const [g, v] of choice.changes) next.groups[g] = v;
    this.force = "ExitMarker";
    try {
      this.changeSync(next, {
        kind: "choice",
        text: "Chosen: " + choice.groupName + ": " + choice.label,
      });
    } finally {
      this.force = null;
    }
    if (!lane.pending && lane.target === before) {
      this.note("choice", "That choice doesn't change the music here");
      this.requeue(lane);
    }
  }
  // Nothing follows this piece: it plays its outro to the end, then playback
  // stops with the log kept.
  finishAt(e) {
    const lane = this.music(),
      cur = lane?.cur;
    if (!cur || cur.entryRef !== e) return;
    e.applied = true;
    this.cancelPlan(lane);
    if (lane.next?.fromCursor) lane.ahead.unshift(lane.next.segment.id);
    for (const item of [...lane.items])
      if (item.kind !== "stinger" && item.start > this.now) this.drop(lane, item);
    lane.next = null;
    if (cur.stopAt < cur.endAt) {
      cur.points = cur.points.filter(([t]) => t < cur.exitAt);
      cur.stopAt = cur.endAt;
      if (cur.voice) automate(cur.voice.master.gain, cur.points, this.now);
      this.snap(cur);
    }
    lane.finish = cur;
    this.note("choice", "Chosen: finish with " + e.name);
  }
  finished(lane) {
    const item = lane.finish,
      e = item.entryRef;
    for (const active of this.lanes) {
      for (const overlay of active.items) {
        if (overlay.kind !== "stinger") continue;
        overlay.stopAt = Math.min(overlay.stopAt, item.stopAt);
        this.snap(overlay);
      }
    }
    lane.finish = null;
    e.after = {
      sync: clone(this.sync),
      sequences: [...this.sequences],
      gap: item.stopAt - item.origin,
    };
    this.halt();
    this.phase = "stopped";
    e.endPos = e.duration;
    this.finishedAt = this.index;
    this.pendingSeek = { index: this.index, seconds: 0, shown: e.duration };
    this.note("event", "Finished");
  }
  choose(index, id) {
    this.safely(() => {
      this.pick(index, id);
      this.checkpoint();
    });
  }
  pick(index, id) {
    const e = this.entries[index];
    if (!e || !e.options.some((o) => o.id === id)) return;
    const current = this.phase === "setup" ? -1 : this.at().index;
    if (e.selected === id && e.picked) return;
    const was = e.selected;
    e.selected = id;
    e.pickedAt = index === current ? this.at().seconds : 0;
    e.picked = true;
    this.replay = null;
    // A different choice here means a different future: later entries go.
    this.entries.length = index + 1;
    if (
      this.phase === "stopped" &&
      this.finishedAt === index &&
      index === current
    )
      return this.carryOn(index, id);
    if (index < current) {
      e.controller = e.controller?.filter((point) => point.at <= 0);
      e.changes = undefined;
      e.history = undefined;
      e.heardTo = 0;
      delete e.endPos;
      delete e.after;
      this.finishedAt = null;
      if (this.phase === "playing") this.resume(index, 0);
      else {
        this.index = index;
        this.pendingSeek = { index, seconds: 0 };
        this.sync = this.stateAt(e, 0);
        this.player.sync = this.sync;
      }
      return;
    }
    if (index !== this.index || this.phase !== "playing") return;
    const lane = this.music();
    if (e.applied && was === FINISH && lane) {
      lane.finish = null;
      e.applied = false;
      if (id === CARRY || e.selected == null) lane.next = null;
      if (!lane.next) this.queueNext(lane);
    }
    if (e.applied && was !== id && e.before) {
      // Undo the choice already committed before applying the new one.
      this.force = "ExitMarker";
      try {
        this.changeSync(clone(e.before), null);
      } finally {
        this.force = null;
      }
      e.applied = false;
    }
    if (id === CARRY) this.requeue(lane);
    else if (e.locked) this.applyChoice(e);
    else if (lane?.next?.repeat) this.requeue(lane);
  }
  // After a finished entry, another pick starts what it leads to at once, as
  // the next entry: the finished one stays in the log, played out.
  carryOn(index, id) {
    const e = this.entries[index];
    if (!e?.after || id === FINISH) return this.resume(index, 0);
    this.safely(() => {
      this.halt();
      const r = e.record;
      this.now = this.clock();
      this.phase = "playing";
      this.pendingSeek = null;
      this.finishedAt = null;
      this.index = index;
      this.sync = clone(e.after.sync);
      this.sequences = new Map(e.after.sequences);
      const choice = e.choices.get(id);
      if (choice) for (const [g, v] of choice.changes) this.sync.groups[g] = v;
      this.player.sync = this.sync;
      for (const root of this.roots) this.startLane(root);
      const lane = this.music();
      if (lane) {
        lane.afterFinish = e.after.gap;
        if (!choice && r.target) {
          lane.target = r.target;
          lane.steps = r.steps;
          lane.cursor = r.cursor && this.rebuild(r.cursor.spec, r.cursor.count);
          lane.ahead = [...r.ahead];
          let next = this.nextId(lane);
          if (next == null && this.audible(r.target)) {
            lane.cursor = this.cursor(
              r.target,
              null,
              "c|" + (index + 1) + "|" + r.target + "|again",
            );
            next = this.nextId(lane);
          }
          const segment = next && this.segments.get(next);
          if (segment) lane.floating = { segment, load: this.load(segment) };
        }
      }
      this.note("choice", "Carrying on after " + e.name);
      this.reresolve();
      this.step(this.now);
    });
  }
  // Where playback is, or will restart from.
  at() {
    if (this.resumingAt && !this.pendingSeek) return this.resumingAt;
    if (this.phase !== "playing" && this.pendingSeek)
      return {
        index: this.pendingSeek.index,
        seconds: this.pendingSeek.shown ?? this.pendingSeek.seconds,
      };
    const cur = this.music()?.cur,
      e = this.entries[this.index];
    const seconds =
      cur && cur.entryRef === e
        ? Math.min(
            cur.length,
            Math.max(0, Math.max(this.now, cur.start) - cur.origin),
          )
        : (e?.endPos ?? 0);
    return { index: this.index, seconds };
  }

  // ── Download ───────────────────────────────────────────────────────────
  // Keeps a renderable copy of an item, relative to its entry's main piece.
  snap(item) {
    const e = item.entryRef;
    if (!e || !item.recordKey) return;
    let offset = item.offset,
      points = item.points.map(([t, v, j]) => [t - item.origin, v, j]);
    if (item.base) {
      points = [
        ...item.base.points.filter(([t]) => t < item.offset - 1e-6),
        ...points,
      ];
      offset = item.base.offset;
    }
    e.records.set(item.recordKey, {
      segmentId: item.segment.id,
      kind: item.kind,
      takes: item.load.takes,
      virtual: item.load.virtual,
      sync: item.sync ?? clone(this.sync),
      rel: item.origin - e.anchor,
      offset,
      stop: item.stopAt - item.origin,
      points,
    });
  }
  // The whole log on one timeline (seconds from the first entry's origin).
  // The log as one stretch of time: where each entry takes over from the one
  // before, and where the last one ends. `zero` is each piece's own start.
  spans() {
    let zero = 0;
    const spans = [];
    this.entries.forEach((e, i) => {
      const prev = spans[i - 1],
        before = this.entries[i - 1];
      if (prev)
        zero =
          prev.zero +
          (e.gap ?? (before.endPos ?? before.exit) - (e.entry ?? 0));
      const start = prev
        ? prev.zero + (before.endPos ?? before.duration)
        : zero + (e.records?.get("main")?.offset ?? 0);
      spans.push({ zero, start: Math.max(start, prev?.start ?? start) });
    });
    const last = this.entries.at(-1),
      tail = spans.at(-1);
    if (tail)
      tail.end =
        tail.zero +
        (last.endPos ??
          (last.selected === FINISH || last.exit <= 0
            ? last.duration
            : last.exit));
    return spans;
  }
  timeline() {
    const spans = this.spans();
    if (!spans.length) return { position: 0, duration: 0, marks: [] };
    const from = spans[0].start,
      at = this.at(),
      here = spans[Math.min(Math.max(at.index, 0), spans.length - 1)];
    const duration = Math.max(0, spans.at(-1).end - from);
    return {
      position: Math.min(duration, Math.max(0, here.zero + at.seconds - from)),
      duration,
      marks: spans.slice(1).map((s) => s.start - from),
    };
  }
  // Seeks by a position on the whole log.
  seekLog(seconds) {
    const spans = this.spans();
    if (!spans.length) return;
    const t = spans[0].start + Math.max(0, Number(seconds) || 0);
    let index = 0;
    while (index + 1 < spans.length && t >= spans[index + 1].start) index++;
    this.seek(index, t - spans[index].zero);
  }
  records() {
    let T = 0;
    return this.entries.map((e, i) => {
      if (i > 0) T += e.gap;
      return {
        index: i,
        at: T,
        items: [...(e.records ?? new Map()).values()].map((r) => ({
          ...r,
          origin: T + r.rel,
          start: T + r.rel + r.offset,
          end: T + r.rel + r.stop,
          points: r.points.map(([t, v, j]) => [T + r.rel + t, v, j]),
        })),
      };
    });
  }
  async render({
    Renderer = Player,
    Context = globalThis.OfflineAudioContext,
    rate = 48000,
  } = {}) {
    const token = ++this.renderToken;
    this.busy = "Rendering the log…";
    try {
      const items = this.records()
        .flatMap((r) => r.items)
        .filter((r) => !r.virtual && r.end > r.start);
      const first = Math.min(0, ...items.map((r) => r.start)),
        end = Math.max(1, ...items.map((r) => r.end)) - first;
      const ctx = new Context(2, Math.ceil(end * rate) + 1, rate);
      const r = new Renderer(this.media, this.nodes);
      r.settings = this.settings;
      r.ctx = ctx;
      // Audio already decoded for live playback is reused when its rate matches.
      const own = r.buffer?.bind(r);
      const cached = (path) => {
        const b = this.player.buffers?.get(path) ?? this.warm.pinned.get(path);
        return b && (!b.sampleRate || b.sampleRate === rate) ? b : null;
      };
      r.buffer = async (path) => cached(path) ?? own(path);
      for (const item of items) {
        const segment = this.segments.get(item.segmentId);
        if (!segment) throw Error("Missing recorded segment " + item.segmentId);
        let prepared;
        try {
          prepared = await r.prepare(segment, item.takes ?? {});
        } catch (cause) {
          throw Error(
            "Could not render " + this.segmentName(segment) + " (" +
              segment.id + "): " + (cause?.message ?? cause),
            { cause },
          );
        }
        r.sync = item.sync;
        const voice = r.schedule(
          prepared,
          item.start - first,
          item.offset,
          0,
          {},
        );
        automate(
          voice.master.gain,
          item.points.map(([t, v, j]) => [t - first, v, j]),
          0,
        );
        if (item.end - first < end - 0.01)
          voice.master.gain.setValueAtTime(0, item.end - first);
      }
      const buffer = await ctx.startRendering();
      return [
        buffer.getChannelData(0).slice().buffer,
        buffer.getChannelData(1).slice().buffer,
      ];
    } finally {
      if (token === this.renderToken) this.busy = null;
    }
  }

  // ── What the view shows ────────────────────────────────────────────────
  historyLine(text) {
    const { index, seconds } = this.at();
    const entry = this.entries[index];
    if (!entry || this.replay) return;
    const line = { at: seconds, text };
    (entry.history ??= []).push(line);
    return line;
  }
  recordChange(source, id, kind, next, gesture) {
    const label = groupName(id, this.settings);
    const display = (sync) => kind === "parameter"
      ? String(Number(parameterValue(id, sync, this.settings).toFixed(2)))
      : valueName(groupValue(id, sync, this.settings), id, this.settings);
    const before = display(this.sync), after = display(next);
    if (before === after) return;
    const prefix = source + " · " + label + " " + before + " → ";
    const entry = this.entries[this.at().index];
    if (gesture?.line && entry === gesture.entry) {
      gesture.line.text = gesture.prefix + after;
    } else {
      const line = this.historyLine(prefix + after);
      if (gesture && line) Object.assign(gesture, { line, prefix, entry });
    }
  }
  describeBoundary(p) {
    if (!p.history) return;
    const rule = p.boundary.fallback ? "available boundary" :
      p.boundary.cue?.name || spaced(p.sync);
    p.history.text = "Transition to " + p.name + " · " + rule;
    const when = p.boundary.at - p.historyOrigin;
    p.history.when = Number.isFinite(when) ? Math.max(0, when) : undefined;
  }
  cancelPlan(lane) {
    if (lane.pending?.history && !lane.pending.history.text.endsWith("(cancelled)"))
      lane.pending.history.text += " (cancelled)";
    for (const item of lane.pending?.items ?? []) this.dropStingers(lane, item);
    lane.pending = null;
  }
  note(kind, text) {
    const at =
      this.phase === "setup" ? 0 : Math.max(0, this.now - (this.started ?? 0));
    this.log.push({ at, kind, text });
    if (this.log.length > LOG_SIZE)
      this.log.splice(0, this.log.length - LOG_SIZE);
  }
  count(what) {
    this.stats[what] = (this.stats[what] ?? 0) + 1;
  }
  laneName(lane) {
    if (lane.logic) return "Game logic";
    return lane.target ? this.label(lane.target) || "Music" : "Music";
  }
  segmentName(segment) {
    const parent = this.nodes[segment.id]?.parent?.[0],
      kids = (this.nodes[parent]?.children ?? []).filter((k) =>
        this.segments.has(k),
      );
    const i = kids.indexOf(segment.id);
    return i >= 0 && kids.length > 1
      ? "Part " + (i + 1) + " of " + kids.length
      : "Part 1";
  }
  trackName(target, segment) {
    return (this.label(target) || "Music") + " · " + this.segmentName(segment);
  }
  nextTrackName(e) {
    const lane = this.music();
    if (!e || !lane?.cur || this.phase === "stopped") return null;
    const name = (target, segment) => segment ? this.trackName(target, segment) : null;
    // A bridge sounds between cards. Its destination is the next named entry.
    if (lane.cur.kind === "bridge") return name(lane.target, lane.next?.segment);
    if (lane.cur.entryRef !== e) return null;
    if (lane.next?.fresh || lane.next?.then) return name(lane.target, (lane.next.then ?? lane.next).segment);
    if (lane.pending && !this.pendingSeek &&
        (!this.awaiting() || lane.pending.startAt - LEAD < this.commitAt(e, lane.cur)))
      return name(lane.pending.target, lane.pending.dest);
    if (e.selected === FINISH) return null;
    if (!e.applied && e.choices.has(e.selected)) {
      this.commitAt(e, lane.cur);
      const destination = e.lead.destination;
      if (destination.target !== lane.target) return name(destination.target, destination.segment);
      return name(lane.target, lane.next?.segment);
    }
    // Paused input edits take effect when the scheduler resumes.
    if (this.phase === "paused" && this.pendingSeek) {
      const target = resolve(lane.root, this.nodes, this.sync, this.settings).target;
      if (target !== lane.target)
        return name(target, target && this.foresee(lane.cur, target, this.sync, true).dest);
      if (lane.finish && e.selected === CARRY && e.repeats) return e.name;
    }
    return name(lane.target, lane.next?.segment);
  }
  pathOf(lane) {
    const labels = [];
    for (const step of lane.steps)
      for (const [g, v] of step.values)
        if (v !== "0") {
          const text = valueName(v, g, this.settings);
          if (!labels.includes(text)) labels.push(text);
        }
    return labels;
  }
  // Cache tree resolution separately from the listening history of each entry.
  alternatives() {
    const key = JSON.stringify([this.musicRoot, this.sync]);
    if (this.memo.alternatives?.key !== key)
      this.memo.alternatives = {
        key,
        list: this.musicRoot
          ? choices(this.musicRoot, this.nodes, this.sync, this.settings, {
              audible: (t) => this.audible(t),
              bundles: this.bundles,
              local: true,
            })
          : [],
      };
    return this.memo.alternatives.list;
  }
  shortlist(index, segmentId) {
    const heard = new Set([segmentId]);
    const offered = new Set();
    for (const entry of this.entries.slice(0, index)) {
      heard.add(entry.segmentId);
      for (const record of entry.records?.values() ?? [])
        if (!record.virtual) heard.add(record.segmentId);
      for (const [id, choice] of entry.choices) offered.add(id + "|" + choice.target);
    }
    const ranked = this.alternatives().map(choice => {
      const pieces = playlistPieces(choice.target, this.nodes).filter(id => this.audible(id));
      const fresh = pieces.filter(id => !heard.has(id)).length;
      let rank = 2;
      if (pieces.length) {
        if (fresh === pieces.length) rank = 0;
        else if (fresh) rank = 1;
        else rank = 3;
      }
      const previous = offered.has(choice.id + "|" + choice.target);
      const status = ["Unheard music", "Includes unheard music", "Music unknown", "Heard before"][rank];
      return { ...choice, rank, previous, historyLabel: status + (previous ? " · Offered before" : "") };
    }).sort((a, b) => a.rank - b.rank || a.previous - b.previous || b.overlap - a.overlap);
    // Keep configurations that share music: they can unlock different later choices.
    const seen = new Set();
    for (const choice of ranked) {
      const key = [choice.rank, choice.previous, choice.target].join("|");
      choice.sameMusic = seen.has(key);
      seen.add(key);
    }
    return ranked.sort((a, b) => a.rank - b.rank || a.previous - b.previous || a.sameMusic - b.sameMusic);
  }
  parameterList(activeConditions) {
    const segs = [];
    const cur = this.music()?.cur;
    const selected = this.entries[this.at().index];
    if (this.pendingSeek && selected) segs.push(this.segments.get(selected.segmentId));
    else if (cur) segs.push(cur.segment);
    if (!segs.length && this.musicRoot) {
      const target = resolve(
          this.musicRoot,
          this.nodes,
          this.sync,
          this.settings,
        ).target,
        first =
          target &&
          (this.nodes[target]?.type === SEGMENT
            ? target
            : createPlaylist(target, this.nodes, () => 0).next());
      if (first && this.segments.get(first))
        segs.push(this.segments.get(first));
    }
    const drivers = activeConditions.map((c) => this.settings.switchGroups?.[c.id])
      .filter((d) => d?.points?.length);
    const key = JSON.stringify([segs.map((s) => s.id), activeConditions.map((c) => c.id)]);
    if (this.memo.parameters?.key !== key) {
      const found = new Map();
      for (const s of segs)
        for (const p of syncControls(s, this.nodes, this.settings).parameters) {
          const had = found.get(p.id);
          found.set(
            p.id,
            had
              ? {
                  ...had,
                  min: Math.min(had.min, p.min),
                  max: Math.max(had.max, p.max),
                }
              : p,
          );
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
    return this.memo.parameters.list.map((p) => ({
      id: p.id,
      name: this.settings?.names?.[p.id]
        ? groupName(p.id, this.settings)
        : "Game level",
      min: p.min,
      max: p.max,
      value: parameterValue(p.id, this.sync, this.settings),
      initial: p.initial,
    }));
  }
  layersOf(item) {
    if (!item?.voice) return { total: 0, audible: 0 };
    const lineage = ancestors(item.segment.id, this.nodes).reduce(
      (sum, id) => sum + syncDb(id, this.nodes, this.sync, this.settings),
      0,
    );
    const ids = [...(item.voice.layers?.keys() ?? [])];
    return {
      total: ids.length,
      audible: ids.filter(
        (id) =>
          lineage + syncDb(id, this.nodes, this.sync, this.settings) > -60,
      ).length,
    };
  }
  snapshot() {
    const at = this.phase === "setup" ? { index: -1, seconds: 0 } : this.at(),
      cur = this.music()?.cur;
    const entries = this.entries.map((e, i) => {
      const state =
        i < at.index ? "past" : i === at.index ? "current" : "ahead";
      const playingHere =
        state === "current" && this.phase === "playing" && cur?.entryRef === e;
      const outgoing = state === "past" && e.main?.voice && !this.pendingSeek;
      const pastPosition = outgoing
        ? Math.min(this.now, e.main.stopAt) - e.main.origin
        : (e.records?.get("main")?.stop ?? e.endPos ?? e.duration);
      return {
        id: e.id,
        name: e.name,
        path: e.path,
        duration: e.duration,
        entry: e.entry,
        exit: e.exit,
        position:
          state === "current"
            ? at.seconds
            : state === "past"
              ? Math.max(0, Math.min(e.duration, pastPosition))
              : 0,
        state,
        fading: !!outgoing && this.now >= e.main.fadeOutAt && this.now < e.main.stopAt,
        history: e.history ?? [],
        layers: playingHere
          ? this.layersOf(cur)
          : (e.layers ?? { total: 0, audible: 0 }),
        options: e.options.map((o) => ({ ...o })),
        selected: e.selected,
        isDefault:
          !e.picked && e.selected != null && e.selected === this.defaultOf(e),
        // Only the piece playing locks, between its commit point and its exit:
        // earlier entries stay open, since choosing again there branches.
        locked: !!e.locked && playingHere,
        holding: !!e.holding && state === "current",
      };
    });
    const current = this.entries[at.index];
    const activeConditions = conditions(
        this.phase === "playing" ? this.lanes.map((l) => l.root) : this.roots,
        this.nodes,
        this.sync,
        this.settings,
      );
    return {
      phase: this.phase,
      startEvents: this.starts.map((e) => ({ id: e.id, name: spaced(e.name) })),
      startEvent: this.startEvent,
      decisionMode: this.mode,
      conditions: activeConditions.filter((c) => !this.settings.switchGroups?.[c.id]?.points?.length),
      parameters: this.parameterList(activeConditions),
      entries,
      nextTrackName: this.nextTrackName(current),
      current: current
        ? {
            index: at.index,
            name: current.name,
            position: at.seconds,
            duration: current.duration,
          }
        : null,
      timeline: this.timeline(),
      canDownload: this.entries.length > 0 && !this.busy,
      busy: this.busy,
    };
  }
}
