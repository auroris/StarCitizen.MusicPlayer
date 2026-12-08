// Which of the listener's events the music depends on ("required"): a hint
// for the view, derived from the engine's notifications as the record is fed
// (music-session-record.js), so the same log always gives the same marks and
// nothing needs keeping up to date. It costs no replays; the removal's trial
// (music-session-remove.js) stays the exact answer.
//
// An event is required "open" while what it did is only a plan: a command
// whose own step plans, replaces or cancels the music lane's transition. The
// mark goes when the plan it made is replaced or cancelled before it commits
// (the listener changed their mind), and is "locked" when it commits. A piece
// entered on the music lane locks the last event that effectively set each
// setting its switch path read: a write that changed nothing is none; a switch
// group a game parameter drives is set through that parameter, its value read
// where the parameter crossed into it; a wildcard branch reads the value in
// force where its node has branches of its own for other values. A pick
// writes what its command set. Where that last writer is the game's (a cue of
// a piece, on a logic lane or the music's, or an action such a cue delayed),
// the cue's piece was entered through a switch path of its own, and what that
// path depends on counts instead: worked out once, when the piece enters, so
// following the game's logic back is a lookup that cannot loop. Start-up, a
// kept start setting and the game's own commands end it.
//
// Finish and Continue log no command: a Finish is required while it stands
// as its entry's pick (it ends the music), and so is a Continue picked in
// place of one while nothing has been picked for its entry since. Both
// "open". A Continue an input change carried (music-session-record.js) has no
// line of its own: what it did is the change's.
//
// Keys: "i:<command>:<input>", an input command's write of one input (one
// command can set several inputs, each its own line); "p:<command>", a pick's.
import { groupValue, list, NONE } from "./wwise.js";
import { groupsOf } from "./music-logic.js";
import { CONTINUE, FINISH } from "./music-session-record.js";

const EMPTY = Object.freeze(new Set());
const RANK = { open: 1, locked: 2 };

export class Needs {
  constructor(s) {
    this.s = s;
    this.status = new Map(); // key → "open" | "locked"
    this.owners = new Set(); // the keys whose plan the music lane has pending
    this.writes = new Map(); // "group:id" | "parameter:id" → [{ value, by }]
    this.set = new Set(); // groups set directly (not left to a parameter)
    this.voices = new Map(); // voice → the keys its piece's entry depended on
    this.posted = new Map(); // event → the keys behind whoever last posted it
    this.paths = new Map(); // "lane|target" → the switch path that chose it
    this.lines = new Map(); // key → the history lines it is behind
  }
  // One timeline step, after the record has made its lines.
  feed({ command, index, notes }, engine) {
    const music = this.s.musicRoot;
    let lanes = null,
      moved = false,
      planned = false;
    const laneOf = (id) => (lanes ??= engine.lanes()).find((l) => l.id === id || l.root === id);
    const mine = new Set();
    for (const n of notes)
      switch (n.kind) {
        case "gameSyncChanged":
          this.written(n, command, index, laneOf, mine);
          break;
        case "eventPosted":
          this.posted.set(n.event, this.origin(n.source, command, index, null, laneOf));
          break;
        case "pieceEntered":
          this.entered(n);
          break;
        case "transitionPlanned": {
          const steps = laneOf(n.lane)?.steps;
          if (n.target && steps?.at(-1)?.child === n.target) this.paths.set(n.lane + "|" + n.target, steps);
          if (n.root !== music) break;
          this.drop();
          moved = planned = true;
          break;
        }
        case "transitionCancelled":
          if (n.root !== music) break;
          this.drop();
          moved = true;
          planned = false;
          break;
        case "transitionCommitted":
          if (n.root !== music) break;
          for (const k of this.owners) this.mark(k, "locked");
          this.owners.clear();
          break;
      }
    if (!moved || (command?.by !== "input" && command?.by !== "pick")) return;
    const keys = command.by === "pick" ? ["p:" + index] : this.making(mine, laneOf(music), index);
    for (const k of keys) this.mark(k, "open");
    if (planned) this.owners = new Set(keys);
  }
  // Who set what a change set: the listener's command, the start-up or the
  // game's own (none), or the game's logic and what it depends on.
  origin(source, command, index, id, laneOf) {
    if (source?.type === "cue") return this.voices.get(source.voice) ?? this.depends(laneOf(source.lane)?.steps);
    if (source?.type === "delayed") return this.posted.get(source.event) ?? EMPTY;
    if (command?.by === "pick") return new Set(["p:" + index]);
    if (command?.by === "input" && id != null) return new Set(["i:" + index + ":" + id]);
    return EMPTY;
  }
  written(n, command, index, laneOf, mine) {
    for (const c of n.changes) {
      if (c.type === "group") c.after == null ? this.set.delete(c.id) : this.set.add(c.id);
      if ((c.before ?? null) === (c.after ?? null)) continue;
      const by = this.origin(n.source, command, index, c.id, laneOf),
        key = c.type + ":" + c.id;
      if (!this.writes.has(key)) this.writes.set(key, []);
      this.writes.get(key).push({ value: c.after ?? null, by });
      if (command?.by === "input" && n.source?.type === "command") mine.add(c.id);
    }
  }
  // The keys an input command that moved the music made it with: those of
  // the inputs the music lane's switch path reads, else all it set.
  making(ids, lane, index) {
    const read = new Set(),
      drivers = this.s.settings?.switchGroups ?? {};
    for (const [g] of this.reads(lane?.steps)) {
      read.add(g);
      if (drivers[g]?.parameter != null && !this.set.has(g)) read.add(String(drivers[g].parameter));
    }
    const found = [...ids].filter((id) => read.has(id));
    return (found.length ? found : [...ids]).map((id) => "i:" + index + ":" + id);
  }
  entered(n) {
    const key = n.lane + "|" + n.target;
    let steps = n.steps;
    // A piece of the music the lane plays on while a move elsewhere is
    // planned (or after one was given up) was chosen by the path before.
    if (steps?.at(-1)?.child === n.target) this.paths.set(key, steps);
    else steps = this.paths.get(key) ?? steps;
    const deps = this.depends(steps);
    this.voices.set(n.voice, deps);
    if (n.root === this.s.musicRoot && n.voiceKind === "segment") for (const k of deps) this.mark(k, "locked");
  }
  // The settings a switch path read: [group, value], value null where a
  // wildcard branch was taken at a node with branches for other values.
  reads(steps) {
    const out = [];
    for (const step of steps ?? []) {
      let at = list(this.s.nodes?.[step.container]?.AkDecisionTree?.pNodes?.Node)[0];
      for (const [g, key] of step.values ?? []) {
        const options = list(at?.pNodes?.Node);
        if (key !== "0") out.push([g, key]);
        else if (options.some((o) => o.key !== "0")) out.push([g, null]);
        at = options.find((o) => o.key === key);
      }
    }
    return out;
  }
  depends(steps) {
    const keys = new Set();
    for (const [g, value] of this.reads(steps)) for (const k of this.writer(g, value)) keys.add(k);
    return keys.size ? keys : EMPTY;
  }
  // The keys behind the last write that made group `g` read `value` (null:
  // the value in force), not counting writes that left it so.
  writer(g, value) {
    const settings = this.s.settings,
      driver = settings?.switchGroups?.[g],
      param = driver?.points?.length && !this.set.has(g) ? String(driver.parameter) : null,
      writes = this.writes.get(param != null ? "parameter:" + param : "group:" + g) ?? [];
    const read = param != null ? (x) => groupValue(g, { groups: {}, parameters: x == null ? {} : { [param]: x } }, settings) : (x) => x ?? NONE;
    const v = value ?? (writes.length ? read(writes.at(-1).value) : null);
    let i = writes.findLastIndex((w) => read(w.value) === v);
    if (i < 0) return EMPTY;
    while (i > 0 && read(writes[i - 1].value) === v) i--;
    return i === 0 && read(null) === v ? EMPTY : writes[i].by;
  }
  // The plan pending on the music lane went: its owners' open marks go too.
  drop() {
    for (const k of this.owners) if (this.status.get(k) === "open") this.mark(k, null);
    this.owners.clear();
  }
  mark(k, as) {
    const was = this.status.get(k);
    if (was === as || (was === "locked" && as === "open")) return;
    if (as) this.status.set(k, as);
    else this.status.delete(k);
    for (const line of this.lines.get(k) ?? []) this.paint(line);
  }
  // The keys behind one of the listener's lines.
  keys(line) {
    if (line.kind === "pick") return (line.commands ?? []).map((c) => "p:" + c);
    if (line.kind === "input") return (line.commands ?? []).map((c) => "i:" + c + ":" + line.input);
    return [];
  }
  // A line of the listener's, or a command more behind it.
  attach(line) {
    for (const k of this.keys(line)) {
      if (!this.lines.has(k)) this.lines.set(k, []);
      const had = this.lines.get(k);
      if (!had.includes(line)) had.push(line);
    }
    this.paint(line);
  }
  paint(line) {
    let best = null;
    for (const k of this.keys(line)) {
      const as = this.status.get(k);
      if (as && (!best || RANK[as] > RANK[best])) best = as;
    }
    if (best) line.required = best;
    else delete line.required;
  }
  // An entry's Continue and Finish lines, after a mark for it (`marks`, the
  // entry's marks in order). Only the last mark stands; a Continue gave up a
  // Finish when that was the pick it replaced, the mark before it: an order
  // that is the rule itself, not a guess at it.
  marked(e, marks) {
    const last = marks.at(-1),
      gaveUp = last.id === CONTINUE && marks.at(-2)?.id === FINISH,
      required = !last.carried && (last.id === FINISH || gaveUp);
    for (const line of e.history) {
      if (line.mark == null) continue;
      if (required && line.mark === last.at && line.option === last.id) line.required = "open";
      else delete line.required;
    }
  }
  // The required events as a saved log lists them: { command, input?, as }
  // (input for an input command, each input of it apart) or { mark, as },
  // places in the log's commands and marks.
  saved(entries, marks) {
    const out = [],
      seen = new Set();
    const add = (x) => {
      const id = JSON.stringify(x);
      if (seen.has(id)) return;
      seen.add(id);
      out.push(x);
    };
    for (const e of entries)
      for (const line of e.history) {
        if (!line.required) continue;
        if (line.mark != null) {
          const mark = marks.findIndex((m) => m.at === line.mark && m.entry === line.entry && m.id === line.option);
          if (mark >= 0) add({ mark, as: line.required });
          continue;
        }
        for (const c of line.commands ?? []) {
          const as = this.status.get(this.keys({ ...line, commands: [c] })[0]);
          if (as) add({ command: c, ...(line.kind === "input" && { input: line.input }), as });
        }
      }
    return out.sort((a, b) => (a.mark ?? -1) - (b.mark ?? -1) || (a.command ?? 0) - (b.command ?? 0));
  }
}
