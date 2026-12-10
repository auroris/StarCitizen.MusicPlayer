import type { Destination, HistoryLine, Layers, LoggedCommand, RankedChoice, RecordedVoice, SessionEntry, SessionMark } from "../../../types/music-session.d.ts";
import type { SyncState } from "./sync.ts";
import type { GameSync } from "../../audio/wwise.ts";
import type { resolve } from "../model.ts";
import type { MusicEngine, EngineNote } from "../engine/engine.ts";
import type { MusicSession } from "./session.ts";
// What the Music Logic view shows, derived from a run of the music engine:
// the log entries ("bricks") from pieceEntered on the music lane, their
// history lines from game-sync changes, picks, transitions and what else the
// music system and the game's logic lanes did, the final record of
// every voice that sounded, and the listener's picks (session marks). The
// same commands and marks always derive the same record.
import { RATE, toSeconds as sec } from "../engine/engine.ts";
import { groupValue, list, parameterValue } from "../../audio/wwise.ts";
import { choices, groupName, valueName } from "../advisor.ts";
import { playlistPieces } from "../model.ts";
import { spaced } from "../../catalog/value-names.ts";
import { SYNC_LABEL, decisionPoints, leaveBy } from "./points.ts";
import { copySync } from "./sync.ts";
import { Needs } from "./needs.ts";

export const CONTINUE = "continue",
  FINISH = "finish";
export const INVALID = "Invalid or incompatible Music Logic log.";
// What a transition line adds for the engine's notes on it.
const NOTES: { [key: string]: string } = { jumpMissing: "jump target missing, from the top", bridgeMissing: "bridge segment missing", entryFallback: "entered at its entry cue" };
// A closing remark on a history line ("(cancelled)"): part of its text, and
// kept apart as `remarks` so the view can say where the line lands before it.
function remark(line: HistoryLine, text: string) {
  const said = " (" + text + ")";
  line.text += said;
  line.remarks = (line.remarks ?? "") + said;
}
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
type PieceEntered = Extract<EngineNote, { kind: "pieceEntered" }>;

export class Record {
  declare s: MusicSession;
  declare floor: number;
  declare layers: Map<number, Layers>;
  declare live: boolean;
  entries: SessionEntry[];
  sync: SyncState;
  syncChanges: { at: number; sync: GameSync }[];
  voices: Map<string, RecordedVoice>;
  done: Map<string, RecordedVoice>;
  owners: Map<string, SessionEntry>;
  bridge: string | null;
  line: HistoryLine | null;
  gestures: Map<string, { line: HistoryLine; prefix: string; entry: SessionEntry }>;
  cues: { e: SessionEntry; at: number; after: number; event: number; line: HistoryLine; shown?: boolean }[];
  swaps: { voice: string; track: number; take: number; at: number; line: HistoryLine }[];
  memo: { key: string; list: ReturnType<typeof choices> } | null;
  needs: Needs;
  marks: Map<number, SessionMark[]>;
  switchParameters: Set<string>;
  command: LoggedCommand | null = null;
  index: number | null = null;

  // s: the session, for its catalog, nodes, segments, settings, bundles and music root,
  // its names (label, trackName, segmentName, eventLabel), layersOf and note.
  constructor(s: MusicSession, { floor = 0, layers = new Map<number, Layers>(), live = false } = {}) {
    Object.assign(this, { s, floor, layers, live });
    this.entries = [];
    this.sync = { groups: {}, parameters: {} };
    this.syncChanges = [];
    this.voices = new Map();
    this.done = new Map();
    this.owners = new Map();
    this.bridge = null;
    this.line = null;
    this.gestures = new Map();
    this.cues = []; // event cues fired in the step being fed
    this.swaps = []; // swap lines not yet landed
    this.memo = null;
    this.needs = new Needs(s); // which of the listener's events the music depends on
    this.marks = new Map(); // entry index → its marks, in order
    this.switchParameters = new Set(Object.values(s.settings?.switchGroups ?? {}).map(group => String(group.parameter)));
  }
  current() {
    return this.entries.at(-1) ?? null;
  }
  owner(voiceId: string) {
    return this.owners.get(voiceId) ?? null;
  }
  voice(id: string) {
    return this.voices.get(id) ?? this.done.get(id) ?? null;
  }
  // One timeline step: a logged command (`index` its place in the log) with
  // its notifications, or a batch of internal events.
  feed({ at, command, index, notes }: { at: number; command?: LoggedCommand; index?: number; notes: EngineNote[] }, engine: MusicEngine) {
    this.command = command ?? null;
    this.index = command ? index ?? null : null;
    if (command?.by === "pick" && command.entry !== undefined && command.option !== undefined && this.entries[command.entry]) {
      this.chosen(this.entries[command.entry], command, at);
      this.entries[command.entry].taken = command.option;
    }
    for (const n of notes) this.note(n, engine);
    this.settle(at, engine);
    this.needs.feed({ command, index, notes }, engine);
    const e = this.current();
    // Openings offered while a move was only planned go once it is committed.
    const settled = e?.siblings && notes.some((n: EngineNote) => n.kind === "transitionCommitted" && n.root === this.s.musicRoot);
    if (e && (command || settled || notes.some((n: EngineNote) => n.kind === "gameSyncChanged"))) this.label(e, engine);
    this.track(engine, at, notes.some((n: EngineNote) => n.kind === "laneStopped" && n.root === this.s.musicRoot));
    this.command = this.index = null;
  }
  mark(m: SessionMark) {
    const e = this.entries[m.entry];
    // A way on stays a valid pick after the inputs it set re-ranked the list.
    if (!e || !(e.choices.has(m.id) || e.options.some((o) => o.id === m.id))) throw Error(INVALID);
    // Continue and Finish log no command: the mark is their line. Not the
    // Continue an input change logs as it takes the place of a Finish
    // (carried): that is the change's doing (music-session.ts change()).
    if ((m.id === CONTINUE || m.id === FINISH) && !m.carried)
      this.put(e, { at: this.secondsAt(e, m.at), text: "Chosen: " + (m.id === FINISH ? "Finish" : "Continue"), kind: "pick", entry: m.entry, option: m.id, mark: m.at });
    e.pick = m.id;
    e.picked = true;
    if (m.resume) e.playedOut = true;
    if (!this.marks.has(m.entry)) this.marks.set(m.entry, []);
    this.marks.get(m.entry)!.push(m);
    this.needs.marked(e, this.marks.get(m.entry)!);
  }
  // The listener's events the music depends on, as a saved log lists them
  // (music-session-needs.ts); `marks` the log's.
  required(marks: SessionMark[]) {
    return this.needs.saved(this.entries, marks);
  }
  note(n: EngineNote, engine: MusicEngine) {
    const s = this.s,
      music = s.musicRoot;
    switch (n.kind) {
      case "playlistPickLate":
        this.system(n.at,{ text:"The next playlist piece was already committed.",kind:"pick" });
        return;
      case "pieceEntered":
        if (n.root !== music) {
          if (this.live && n.role === "start" && n.voiceKind === "segment")
            this.say("transition", "Logic timer · " + s.segmentName(n.segment));
          if (n.voiceKind === "segment") this.system(n.at, { text: "Logic timer · " + s.trackName(n.target, n.segment), kind: "logic" });
          return;
        }
        if (n.at < this.floor) return;
        if (n.voiceKind === "bridge") {
          this.bridge = n.voice;
          this.system(n.at, { text: "Bridge · " + this.pieceName(n.segment), kind: "bridge" });
        } else this.enter(n, engine);
        return;
      case "stingerScheduled": {
        const e = this.current();
        if (!e) return;
        this.attach(n.voice, e, engine);
        if (n.root !== music) return;
        const v = engine.voices().find((x) => x.id === n.voice),
          lands = v && v.entryAt !== n.at ? { when: Math.max(0, sec(v.entryAt - e.origin)) } : {};
        return this.system(n.at, { text: "Stinger · " + this.pieceName(n.segment), kind: "stinger", ...lands });
      }
      case "trackSwitched":
        if (n.root === music) this.swapped(n, engine);
        return;
      case "gameSyncChanged":
        return this.changed(n, engine);
      case "transitionPlanned":
        if (n.root === music) this.planned(n);
        return;
      case "transitionCancelled":
        if (n.root === music && this.current()) this.current()!.leaveAt = null;
        if (n.root === music && this.line) {
          if (!this.line.text.endsWith("(cancelled)")) remark(this.line, "cancelled");
          this.line = null;
        }
        return;
      case "transitionCommitted":
        if (n.root === music) this.line = null;
        return;
      case "cueFired": {
        if (this.live) this.say("event", s.eventLabel(n.event));
        const e = this.current();
        // Held until the step is over: an event whose effect shows as a game
        // line naming it needs no line of its own (settle()).
        if (e && n.at >= this.floor)
          this.cues.push({ e, after: this.lines(e), event: n.event, at: n.at, line: n.root === music
            ? { at: this.secondsAt(e, n.at), text: "Music event · " + s.eventLabel(n.event), kind: "event" }
            : { at: this.secondsAt(e, n.at), text: "Logic event · " + s.eventLabel(n.event), kind: "logic" } });
        return;
      }
      case "nothingToPlay":
        if (this.live && n.root === music) this.say("segment", "No music for this situation");
        if (n.root === music) this.system(n.at, { text: "No music for this situation", kind: "logic" });
        return;
    }
  }
  // A line of what the music system or the game's logic did, on the entry
  // playing at `t`.
  system(t: number, line: Omit<HistoryLine, "at">) {
    const e = this.current();
    if (e && t >= this.floor) this.put(e, { at: this.secondsAt(e, t), ...line });
  }
  // How many of an entry's lines are not a mark's.
  lines(e: SessionEntry) {
    return e.history.reduce((n, x) => n + Number(x.mark == null), 0);
  }
  // Lines stand in time order, the others in the order they were fed (after
  // the first `after` of them, by default all) and a mark's after every other
  // line at or before its time: a re-simulation makes the marks once the run
  // is over, and must come out the same. Logic lanes loop: a logic line said
  // again with only logic lines since is counted on the first ("×3").
  put(e: SessionEntry, line: HistoryLine, after = this.lines(e)) {
    const h = e.history;
    let i = 0;
    for (let n = 0; n < after; i++) if (h[i].mark == null) n++;
    for (let j = i - 1; line.kind === "logic" && j >= 0 && (h[j].kind === "logic" || h[j].mark != null); j--) {
      const x = h[j];
      if ((x.said ?? x.text) !== line.text) continue;
      x.said ??= x.text;
      x.times = (x.times ?? 1) + 1;
      x.text = x.said + " ×" + x.times;
      return x;
    }
    if (line.mark != null) for (i = h.length; i && h[i - 1].at > line.at; ) i--;
    else while (i < h.length && h[i].mark != null && h[i].at < line.at) i++;
    h.splice(i, 0, line);
    return line;
  }
  // The end of a step: the event cues fired in it get their lines, where
  // they fired among the others, unless a game line already names them; a
  // swap no longer planned says so.
  settle(at: number, engine: MusicEngine) {
    for (const c of this.cues.reverse()) if (!c.shown) this.put(c.e, c.line, c.after);
    this.cues = [];
    if (!this.swaps.length) return;
    const voices = engine.voices();
    this.swaps = this.swaps.filter((w) => {
      const v = voices.find((x) => x.id === w.voice);
      if (v?.swaps?.some((x) => x.track === w.track && x.take === w.take && x.at === w.at)) return w.at > at;
      remark(w.line, "cancelled");
      return false;
    });
  }
  // A switch track swapping sub-track: one line per track until it lands, a
  // newer swap taking the place of one still to come.
  swapped(n: Extract<EngineNote, { kind: "trackSwitched" }>, engine: MusicEngine) {
    const e = this.current();
    if (!e || n.at < this.floor) return;
    const s = this.s,
      v = engine.voices().find((x) => x.id === n.voice),
      tracks = (v && s.segments?.get(v.segment)?.tracks) ?? [],
      i = tracks.findIndex((t) => t.id === n.track),
      params = s.nodes?.[n.track]?.SwitchParams,
      value = params && list(params.arSwitchAssoc)[Number(n.take)],
      named = value != null && params && s.settings?.names?.[value] ? valueName(value, params.uGroupID, s.settings) : null;
    const text = "Layer swap · " + (s.settings?.names?.[n.track] ?? (i >= 0 ? "L" + (i + 1) : "Layer")) + " → " + (named ?? "T" + (Number(n.take) + 1)),
      when = Math.max(0, sec(n.switchAt - e.origin)),
      had = this.swaps.find((w) => w.voice === n.voice && w.track === n.track);
    if (had) {
      Object.assign(had.line, { text, when });
      return void Object.assign(had, { take: n.take, at: n.switchAt });
    }
    const line = this.put(e, { at: this.secondsAt(e, n.at), text, kind: "swap", when });
    this.swaps.push({ line, voice: n.voice, track: n.track, take: n.take, at: n.switchAt });
  }
  // A piece by name: its own, else its container's with its part.
  pieceName(id: number) {
    const s = this.s;
    return s.label(id) || s.trackName(s.nodes?.[id]?.parent?.[0] ?? id, id);
  }
  enter(n: PieceEntered, engine: MusicEngine) {
    const s = this.s,
      v = engine.voices().find((x) => x.id === n.voice),
      seg = s.catalog.segment(n.segment),
      index = this.entries.length,
      prev = this.current();
    const e: SessionEntry = {
      id: "e" + index + "@" + n.at,
      index,
      segmentId: n.segment,
      target: n.target,
      name: s.trackName(n.target, n.segment),
      path: this.pathOf(n.steps),
      duration: sec(seg.length),
      entry: sec(seg.entry),
      exit: sec(seg.exit),
      origin: v?.origin ?? n.at,
      enteredAt: n.at,
      voice: n.voice,
      records: new Map(),
      choices: new Map(),
      options: [],
      shortlist: [],
      rankedFor: null,
      taken: null,
      points: null,
      repeats: false,
      record: { sync: copySync(engine.gameSync()), takes: v?.takes ? { ...v.takes } : null },
      history: [],
      changes: [],
      pick: null,
      picked: false,
      playedOut: false,
      layers: this.layers.get(index),
    };
    if (prev) {
      prev.endPos = clamp(sec(n.at - prev.origin), 0, prev.duration);
      if (this.live) prev.layers = s.layersOf(prev.voice) ?? prev.layers;
    }
    this.entries.push(e);
    this.attach(n.voice, e, engine);
    if (this.bridge && n.transition) this.attach(this.bridge, e, engine);
    this.bridge = null;
    this.label(e, engine);
    if (this.live) this.say(n.transition ? "transition" : "segment", "Now: " + e.name);
  }
  // "Continue" names what the system would play next, when that is another
  // piece; an outro of a second or more offers "Finish".
  label(e: SessionEntry, engine: MusicEngine) {
    const s = this.s,
      v = this.voice(e.voice) ?? engine.voices().find((x) => x.id === e.voice);
    if (!v) return;
    const nextPiece = (n: EngineNote): n is PieceEntered =>
      n.kind === "pieceEntered" && n.root === s.musicRoot && n.voiceKind === "segment" && n.voice !== e.voice;
    const p = engine.preview([], { until: Math.max(engine.time, v.exitAt) + 2 * RATE, stop: nextPiece });
    const next = p.notes.find(nextPiece);
    e.repeats = next?.segment === e.segmentId;
    const label = !next || e.repeats ? "Continue" : "Continue · " + s.segmentName(next.segment);
    const outro = e.duration - e.exit >= 1;
    // The ways on are ranked for the inputs as they stand: a change during
    // the piece re-ranks them. Every way ever offered stays a valid pick,
    // and the one taken stays listed (first) so the row can still show it.
    // So does a playlist moving on: it opens with another piece.
    const sync = copySync(engine.gameSync()),
      key = this.optionKey(sync) + JSON.stringify(engine.playlistState?.() ?? {});
    if (e.rankedFor !== key) {
      e.rankedFor = key;
      e.shortlist = this.shortlist(e.index, e.segmentId, sync, engine);
      // Earlier logs record a playlist pick without a file-specific draw.
      for (const c of e.shortlist) {
        if (!c.file) continue;
        const id = c.id.slice(0, c.id.lastIndexOf("/"));
        e.choices.set(id, { ...c, id, file: undefined });
      }
      for (const c of e.shortlist) e.choices.set(c.id, c);
      e.points = null;
    }
    const taken = e.taken && !e.shortlist.some((c) => c.id === e.taken) ? e.choices.get(e.taken) : null;
    // While the move to a picked opening is only planned, the playlist's other
    // openings stay on offer: the newest pick replaces it.
    const picked = e.taken ? e.choices.get(e.taken) : null,
      planned = engine.lanes().find((l) => l.root === s.musicRoot)?.pending?.target,
      base = picked?.file && planned === picked.target ? e.taken!.slice(0, e.taken!.lastIndexOf("/") + 1) : null,
      listed = new Set(e.shortlist.map((c) => c.id)),
      siblings = base ? [...e.choices.values()].filter((c) => c.file && c.id !== e.taken && c.id.startsWith(base) && !listed.has(c.id)) : [];
    e.siblings = siblings.length > 0;
    e.options = [
      { id: CONTINUE, kind: "own", label, detail: "" },
      ...(outro ? [{ id: FINISH, kind: "own", label: "Finish", detail: "" }] : []),
      ...[...(taken ? [taken] : []), ...siblings, ...e.shortlist].map((c) => {
        const needs = c.changes.map(([g, x]: [number, number]) => ({ group: g, name: groupName(g, s.settings), value: x, valueName: valueName(x, g, s.settings) }));
        for (const [id, value] of Object.entries<number>(c.inputs?.parameters ?? {}))
          needs.push({ group: Number(id), name: groupName(id, s.settings), value, valueName: String(value) });
        return {
          id: c.id,
          kind: "input",
          label: c.groupName + ": " + c.label,
          music: c.file ? s.trackName(c.target, c.file.segment) + " · " + c.file.segment : s.label(c.target) || "Music",
          needs,
          elsewhere: c.elsewhere,
          sync: SYNC_LABEL[c.leave.sync],
          status: c.historyLabel,
          detail: [s.label(c.target), c.historyLabel, ...needs.slice(1).map((n) => n.name + ": " + n.valueName)].filter(Boolean).join(" · "),
        };
      }),
    ];
  }
  // Where the piece can be left for the destinations on offer (those that
  // fit where the music is, when there are any), in seconds into the piece.
  points(e: SessionEntry) {
    const s = this.s,
      near = e.shortlist.filter((c) => !c.elsewhere),
      d = decisionPoints(s.catalog, e.segmentId, (near.length ? near : e.shortlist).map((c) => c.leave));
    return { anywhere: d.anywhere, at: d.points.map(sec) };
  }
  attach(id: string, e: SessionEntry, engine: MusicEngine) {
    this.owners.set(id, e);
    const v = this.voice(id) ?? engine.voices().find((x) => x.id === id);
    if (v) e.records.set(id, v);
  }
  // Voice records follow the engine; a voice that leaves the schedule after
  // it started is final as it was, cut where it left.
  track(engine: MusicEngine, at: number, musicStopped: boolean) {
    const seen = new Set<string>();
    for (const v of engine.voices()) {
      if (v.silent) continue;
      seen.add(v.id);
      this.voices.set(v.id, v);
      this.owners.get(v.id)?.records.set(v.id, v);
    }
    for (const [id, v] of this.voices) {
      if (seen.has(id)) continue;
      this.voices.delete(id);
      const e = this.owners.get(id);
      if (musicStopped && e && e.voice === id && v.committed && v.start <= at && at < v.stopAt) e.stoppedAt = at;
      if (v.committed && v.start < at) {
        const done = { ...v, stopAt: Math.min(v.stopAt, at) };
        this.done.set(id, done);
        e?.records.set(id, done);
      } else {
        e?.records.delete(id);
        this.owners.delete(id);
      }
    }
  }
  // Every voice that sounded up to `end`.
  sounded(end: number) {
    return [...this.done.values(), ...[...this.voices.values()].filter((v) => v.committed && v.start < end)].sort(
      (a, b) => a.start - b.start,
    );
  }
  secondsAt(e: SessionEntry, t: number) {
    return clamp(sec(t - e.origin), 0, e.duration);
  }
  changed(n: Extract<EngineNote, { kind: "gameSyncChanged" }>, engine: MusicEngine) {
    const before = this.sync,
      after = copySync(before);
    for (const c of n.changes) {
      const key = c.type === "group" ? "groups" : "parameters";
      if (c.after == null) delete after[key][c.id];
      else after[key][c.id] = c.after;
    }
    this.sync = after;
    // For the download's mix: the values, with the parameters still gliding.
    const glides = engine.gameSync().glides,
      mix = glides ? { ...copySync(after), glides } : copySync(after);
    if (this.syncChanges.at(-1)?.at === n.at) this.syncChanges.at(-1)!.sync = mix;
    else this.syncChanges.push({ at: n.at, sync: mix });
    const s = this.s,
      e = this.current();
    if (this.live)
      for (const c of n.changes)
        if (c.type === "group")
          this.say(s.settings?.stateGroups?.[c.id] ? "state" : "switch", groupName(c.id, s.settings) + " → " + valueName(c.after, c.id, s.settings));
    if (!e) return;
    const seconds = this.secondsAt(e, n.at);
    if (e.changes.at(-1)?.at === seconds) e.changes.at(-1)!.sync = copySync(after);
    else e.changes.push({ at: seconds, sync: copySync(after) });
    const cmd = this.command;
    if (cmd?.by === "start" || cmd?.by === "pick") return;
    let source = "Game",
      kind = "game",
      ids = n.changes.map(c => c.id),
      gesture = null;
    if (cmd?.by === "keep") [source, kind] = ["Kept start setting", "kept"];
    else if (cmd?.by === "input") {
      [source, kind] = ["You set", "input"];
      if (cmd.input) ids = ids.filter(id => cmd.input!.some(input => String(input) === String(id)));
      gesture = cmd.gesture ?? null;
    } else if (!cmd && n.source?.event != null) source = s.eventLabel(n.source.event);
    let shown = false;
    for (const c of n.changes)
      if (ids.includes(c.id)) shown = !!this.history(e, seconds, { source, kind, id: c.id, type: c.type, before, after, gesture, glide: c.glide }) || shown;
    // The cue's event is said by its game line.
    const cue = shown && !cmd && n.source?.type === "cue" && this.cues.find((x) => x.event === n.source?.event && x.at === n.at);
    if (cue) cue.shown = true;
  }
  // A history line is { at, text, kind, when? } (seconds into its entry)
  // plus what made it. kind: "input" (You set), "pick" (Chosen), "game" (the
  // game's logic or an in-music event), "kept" (Kept start setting),
  // "transition"; the music system's "event" (an in-music event whose effect
  // is no game line), "stinger", "swap" (a switch track's sub-track), "bridge"
  // (a transition segment); "logic" (pieces, timers and silence on the
  // game's logic lanes); the view adds "playback" and "waiting". A sync line
  // names its `input`; the listener's own lines (input, pick) list their
  // logged `commands` as places in the timeline's log, every command of a
  // drag on one line (which also names its `gesture`), so the same log
  // always gives the same lines. A pick line names its `entry` and `option`;
  // a Continue or Finish, which log no command, its `mark` (the mark's time).
  // The listener's lines carry `required` ("open" or "locked") while the
  // music probably depends on them (music-session-needs.ts).
  // Every line comes from the re-simulation, played or not.
  history(e: SessionEntry, seconds: number, { source, kind, id, type, before, after, gesture, glide }: { source: string; kind: string; id: number | `${number}`; type: string; before: SyncState; after: SyncState; gesture?: number | null; glide?: { start: number; end: number } }) {
    const settings = this.s.settings;
    const display = (sync: SyncState) =>
      type === "parameter"
        ? String(Number(parameterValue(id, sync, settings).toFixed(2)))
        : valueName(groupValue(id, sync, settings), id, settings);
    const b = display(before),
      a = display(after) + (glide ? " over " + Number(sec(glide.end - glide.start).toFixed(2)) + " s" : "");
    // A drag owns every command it sent, even one that changed nothing shown.
    const held = gesture != null && this.gestures.get(gesture + "|" + id);
    if (held) {
      this.own(held.line);
      return void (held.line.text = held.prefix + a);
    }
    if (b === a) return;
    const prefix = source + " · " + groupName(id, settings) + " " + b + " → ";
    const line = { at: seconds, text: prefix + a, kind, input: this.command?.input?.find((input: number) => String(input) === String(id)) ?? Number(id), ...(gesture != null && { gesture }) };
    if (kind === "input") this.own(line);
    this.put(e, line);
    if (gesture != null) this.gestures.set(gesture + "|" + id, { line, prefix, entry: e });
    return line;
  }
  // The logged command being fed is among those behind `line`.
  own(line: HistoryLine) {
    line.commands ??= [];
    if (this.index != null && !line.commands.includes(this.index)) line.commands.push(this.index);
    this.needs.attach(line);
  }
  chosen(e: SessionEntry, command: LoggedCommand, at: number) {
    const c = command.option && e.choices.get(command.option);
    if (!c) return;
    const music = c.file ? this.s.trackName(c.target, c.file.segment) : this.s.label(c.target);
    const line = { at: this.secondsAt(e, at), text: "Chosen: " + (music ? music + " · " : "") + c.groupName + ": " + c.label, kind: "pick", entry: command.entry, option: command.option };
    this.own(line);
    this.put(e, line);
  }
  // A move planned on the music lane, with the engine's notes on how it had
  // to make it (NOTES).
  planned(n: Extract<EngineNote, { kind: "transitionPlanned" }>) {
    const e = this.current();
    if (!e) return;
    const name = n.target ? this.s.label(n.target) || "another piece" : "silence";
    const rule = n.fallback ? "available boundary" : n.cue || spaced(n.sync);
    // Where the music leaves this piece, for as long as that stands.
    e.leaveAt = n.boundary;
    const notes = (n.notes ?? []).map((x) => NOTES[x]).filter(Boolean);
    this.line = { at: this.secondsAt(e, n.at), text: "Transition to " + name + " · " + rule, when: Math.max(0, sec(n.boundary - e.origin)), kind: "transition" };
    if (notes.length) remark(this.line, notes.join("; "));
    this.put(e, this.line);
  }
  pathOf(steps: ReturnType<typeof resolve>["steps"]) {
    const labels: string[] = [];
    for (const step of steps ?? [])
      for (const [g, v] of step.values)
        if (v !== 0) {
          const text = valueName(v, g, this.s.settings);
          if (!labels.includes(text)) labels.push(text);
        }
    return labels;
  }
  optionKey(sync: SyncState) {
    // Only parameters driving switches can change the destinations on offer.
    return JSON.stringify([sync.groups, Object.entries(sync.parameters).filter(([id]) => this.switchParameters.has(id))]);
  }
  alternatives(sync: SyncState) {
    const s = this.s,
      key = this.optionKey(sync);
    if (this.memo?.key !== key) {
      const list = s.musicRoot ? choices(s.musicRoot, s.nodes, sync, s.settings, {
        audible: (t: number) => s.catalog.audible(t), bundles: s.bundles, classify: true,
      }) : [];
      this.memo = { key, list };
    }
    return this.memo.list;
  }
  // Options ranked by how well they fit the piece playing: changes within
  // the current scene before the rest of the game, then by listening
  // history: unheard music first, then mixes, unknowns, music heard before;
  // earlier offers after fresh ones.
  // `engine`: where its playlists have got to decides how each opens.
  shortlist(index: number, segmentId: number, sync: SyncState, engine: MusicEngine) {
    const s = this.s,
      heard = new Set([segmentId]),
      offered = new Set();
    for (const entry of this.entries.slice(0, index)) {
      heard.add(entry.segmentId);
      for (const r of entry.records?.values() ?? []) if (!r.silent) heard.add(r.segment);
      for (const [id, c] of entry.choices ?? []) offered.add(id + "|" + c.target);
    }
    const ranked = this.alternatives(sync)
      .flatMap((choice): Destination[] => {
        const files = s.catalog.fileChoices(segmentId, choice.target, engine?.playlistState(choice.target)).filter(file => s.catalog.audible(file.segment));
        if (!files.length) return [choice];
        return files.map(file => ({
          ...choice, id: choice.id + "/" + file.segment, file: { ...file, root: s.musicRoot! },
        }));
      })
      .map((choice): RankedChoice => {
        const pieces = choice.file ? [choice.file.segment] : playlistPieces(choice.target, s.nodes).filter((id) => s.catalog.audible(id));
        const fresh = pieces.filter((id) => !heard.has(id)).length;
        let rank = 2;
        if (pieces.length) rank = fresh === pieces.length ? 0 : fresh ? 1 : 3;
        const previous = offered.has(choice.id + "|" + choice.target);
        const status = ["Unheard music", "Includes unheard music", "Music unknown", "Heard before"][rank];
        const leave = leaveBy(s.catalog, segmentId, choice.file?.probe ?? choice.target);
        return { ...choice, rank, previous, leave, sameMusic: false, historyLabel: status };
      })
      .sort((a, b) => Number(a.elsewhere) - Number(b.elsewhere) || a.rank - b.rank || Number(a.previous) - Number(b.previous) || b.overlap - a.overlap);
    // Configurations that share music stay: they can unlock different later choices.
    const seen = new Set();
    for (const choice of ranked) {
      const key = [choice.elsewhere, choice.rank, choice.previous, choice.file?.segment ?? choice.target].join("|");
      choice.sameMusic = seen.has(key);
      seen.add(key);
    }
    return ranked.sort((a, b) => Number(a.elsewhere) - Number(b.elsewhere) || a.rank - b.rank || Number(a.previous) - Number(b.previous) || Number(a.sameMusic) - Number(b.sameMusic));
  }
  say(kind: string, text: string) {
    this.s.note(kind, text);
  }
}
