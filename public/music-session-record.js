// What the Music Logic view shows, derived from a run of the music engine:
// the log entries ("bricks") from pieceEntered on the music lane, their
// history lines from transitions and game-sync changes, the final record of
// every voice that sounded, and the listener's picks (session marks). The
// same commands and marks always derive the same record.
import { RATE, toSeconds as sec } from "./music-engine.js";
import { groupValue, parameterValue } from "./wwise.js";
import { choices, groupName, valueName } from "./music-advisor.js";
import { playlistPieces } from "./music-logic.js";
import { spaced } from "./library.js";
import { SYNC_LABEL, decisionPoints, leaveBy } from "./music-session-points.js";
import { copySync } from "./music-session-sync.js";

export const CONTINUE = "continue",
  FINISH = "finish";
export const INVALID = "Invalid or incompatible Music Logic log.";
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const entersMusic = (root) => (n) => n.kind === "pieceEntered" && n.root === root && n.voiceKind === "segment";

export class Record {
  // s: the session, for its catalog, nodes, settings, bundles and music root,
  // its names (label, trackName, segmentName, eventLabel), layersOf and note.
  constructor(s, { floor = 0, layers = new Map(), live = false } = {}) {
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
    this.memo = null;
    this.switchParameters = new Set(Object.values(s.settings?.switchGroups ?? {}).map(group => String(group.parameter)));
  }
  current() {
    return this.entries.at(-1) ?? null;
  }
  owner(voiceId) {
    return this.owners.get(voiceId) ?? null;
  }
  voice(id) {
    return this.voices.get(id) ?? this.done.get(id) ?? null;
  }
  // One timeline step: a logged command with its notifications, or a batch
  // of internal events.
  feed({ at, command, notes }, engine) {
    this.command = command ?? null;
    if (command?.by === "pick" && this.entries[command.entry]) {
      this.chosen(this.entries[command.entry], command.option, at);
      this.entries[command.entry].taken = command.option;
    }
    for (const n of notes) this.note(n, engine);
    const e = this.current();
    // Openings offered while a move was only planned go once it is committed.
    const settled = e?.siblings && notes.some((n) => n.kind === "transitionCommitted" && n.root === this.s.musicRoot);
    if (e && (command || settled || notes.some((n) => n.kind === "gameSyncChanged"))) this.label(e, engine);
    this.track(engine, at, notes.some(n => n.kind === "laneStopped" && n.root === this.s.musicRoot));
    this.command = null;
  }
  mark(m) {
    const e = this.entries[m.entry];
    // A way on stays a valid pick after the inputs it set re-ranked the list.
    if (!e || !(e.choices.has(m.id) || e.options.some((o) => o.id === m.id))) throw Error(INVALID);
    e.pick = m.id;
    e.picked = true;
    if (m.resume) e.playedOut = true;
  }
  note(n, engine) {
    const s = this.s,
      music = s.musicRoot;
    switch (n.kind) {
      case "pieceEntered":
        if (n.root !== music) {
          if (this.live && n.role === "start" && n.voiceKind === "segment")
            this.say("transition", "Game logic · " + s.segmentName(n.segment));
          return;
        }
        if (n.at < this.floor) return;
        if (n.voiceKind === "bridge") this.bridge = n.voice;
        else this.enter(n, engine);
        return;
      case "stingerScheduled":
        if (this.current()) this.attach(n.voice, this.current(), engine);
        return;
      case "gameSyncChanged":
        return this.changed(n, engine);
      case "transitionPlanned":
        if (n.root === music) this.planned(n, engine);
        return;
      case "transitionCancelled":
        if (n.root === music && this.current()) this.current().leaveAt = null;
        if (n.root === music && this.line) {
          if (!this.line.text.endsWith("(cancelled)")) this.line.text += " (cancelled)";
          this.line = null;
        }
        return;
      case "transitionCommitted":
        if (n.root === music) this.line = null;
        return;
      case "cueFired":
        if (this.live) this.say("event", s.eventLabel(n.event));
        return;
      case "nothingToPlay":
        if (this.live && n.root === music) this.say("segment", "No music for this situation");
        return;
    }
  }
  enter(n, engine) {
    const s = this.s,
      v = engine.voices().find((x) => x.id === n.voice),
      seg = s.catalog.segment(n.segment),
      index = this.entries.length,
      prev = this.current();
    const e = {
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
  label(e, engine) {
    const s = this.s,
      v = this.voice(e.voice) ?? engine.voices().find((x) => x.id === e.voice);
    if (!v) return;
    const p = engine.preview([], { until: Math.max(engine.time, v.exitAt) + 2 * RATE, stop: (n) => entersMusic(s.musicRoot)(n) && n.voice !== e.voice });
    const next = p.notes.find((n) => entersMusic(s.musicRoot)(n) && n.voice !== e.voice);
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
      base = picked?.file && planned === picked.target ? e.taken.slice(0, e.taken.lastIndexOf("/") + 1) : null,
      listed = new Set(e.shortlist.map((c) => c.id)),
      siblings = base ? [...e.choices.values()].filter((c) => c.file && c.id !== e.taken && c.id.startsWith(base) && !listed.has(c.id)) : [];
    e.siblings = siblings.length > 0;
    e.options = [
      { id: CONTINUE, kind: "own", label, detail: "" },
      ...(outro ? [{ id: FINISH, kind: "own", label: "Finish", detail: "" }] : []),
      ...[...(taken ? [taken] : []), ...siblings, ...e.shortlist].map((c) => {
        const needs = c.changes.map(([g, x]) => ({ group: g, name: groupName(g, s.settings), value: x, valueName: valueName(x, g, s.settings) }));
        for (const [id, value] of Object.entries(c.inputs?.parameters ?? {}))
          needs.push({ group: id, name: groupName(id, s.settings), value, valueName: String(value) });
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
  points(e) {
    const s = this.s,
      near = e.shortlist.filter((c) => !c.elsewhere),
      d = decisionPoints(s.catalog, e.segmentId, (near.length ? near : e.shortlist).map((c) => c.leave));
    return { anywhere: d.anywhere, at: d.points.map(sec) };
  }
  attach(id, e, engine) {
    this.owners.set(id, e);
    const v = this.voice(id) ?? engine.voices().find((x) => x.id === id);
    if (v) e.records.set(id, v);
  }
  // Voice records follow the engine; a voice that leaves the schedule after
  // it started is final as it was, cut where it left.
  track(engine, at, musicStopped) {
    const seen = new Set();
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
      if (musicStopped && e?.voice === id && v.committed && v.start <= at && at < v.stopAt) e.stoppedAt = at;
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
  sounded(end) {
    return [...this.done.values(), ...[...this.voices.values()].filter((v) => v.committed && v.start < end)].sort(
      (a, b) => a.start - b.start,
    );
  }
  secondsAt(e, t) {
    return clamp(sec(t - e.origin), 0, e.duration);
  }
  changed(n, engine) {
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
    if (this.syncChanges.at(-1)?.at === n.at) this.syncChanges.at(-1).sync = mix;
    else this.syncChanges.push({ at: n.at, sync: mix });
    const s = this.s,
      e = this.current();
    if (this.live)
      for (const c of n.changes)
        if (c.type === "group")
          this.say(s.settings?.stateGroups?.[c.id] ? "state" : "switch", groupName(c.id, s.settings) + " → " + valueName(c.after, c.id, s.settings));
    if (!e) return;
    const seconds = this.secondsAt(e, n.at);
    if (e.changes.at(-1)?.at === seconds) e.changes.at(-1).sync = copySync(after);
    else e.changes.push({ at: seconds, sync: copySync(after) });
    const cmd = this.command;
    if (cmd?.by === "start" || cmd?.by === "pick") return;
    let source = "Game",
      ids = n.changes.map((c) => c.id),
      gesture = null;
    if (cmd?.by === "keep") source = "Kept start setting";
    else if (cmd?.by === "input") {
      source = "You set";
      if (cmd.input) ids = ids.filter((id) => cmd.input.includes(id));
      gesture = cmd.gesture ?? null;
    } else if (!cmd && n.source?.event) source = s.eventLabel(n.source.event);
    for (const c of n.changes) if (ids.includes(c.id)) this.history(e, seconds, source, c.id, c.type, before, after, gesture);
  }
  history(e, seconds, source, id, kind, before, after, gesture) {
    const settings = this.s.settings;
    const display = (sync) =>
      kind === "parameter"
        ? String(Number(parameterValue(id, sync, settings).toFixed(2)))
        : valueName(groupValue(id, sync, settings), id, settings);
    const b = display(before),
      a = display(after);
    if (b === a) return;
    const prefix = source + " · " + groupName(id, settings) + " " + b + " → ";
    const held = gesture != null && this.gestures.get(gesture + "|" + id);
    if (held) return void (held.line.text = held.prefix + a);
    const line = { at: seconds, text: prefix + a };
    e.history.push(line);
    if (gesture != null) this.gestures.set(gesture + "|" + id, { line, prefix, entry: e });
  }
  chosen(e, option, at) {
    const c = e.choices.get(option);
    if (!c) return;
    const music = c.file ? this.s.trackName(c.target, c.file.segment) : this.s.label(c.target);
    e.history.push({ at: this.secondsAt(e, at), text: "Chosen: " + (music ? music + " · " : "") + c.groupName + ": " + c.label });
  }
  planned(n) {
    const e = this.current();
    if (!e) return;
    const name = n.target ? this.s.label(n.target) || "another piece" : "silence";
    const rule = n.fallback ? "available boundary" : n.cue || spaced(n.sync);
    // Where the music leaves this piece, for as long as that stands.
    e.leaveAt = n.boundary;
    this.line = { at: this.secondsAt(e, n.at), text: "Transition to " + name + " · " + rule, when: Math.max(0, sec(n.boundary - e.origin)) };
    e.history.push(this.line);
  }
  pathOf(steps) {
    const labels = [];
    for (const step of steps ?? [])
      for (const [g, v] of step.values)
        if (v !== "0") {
          const text = valueName(v, g, this.s.settings);
          if (!labels.includes(text)) labels.push(text);
        }
    return labels;
  }
  optionKey(sync) {
    // Only parameters driving switches can change the destinations on offer.
    return JSON.stringify([sync.groups, Object.entries(sync.parameters).filter(([id]) => this.switchParameters.has(id))]);
  }
  alternatives(sync) {
    const s = this.s,
      key = this.optionKey(sync);
    if (this.memo?.key !== key) {
      const list = s.musicRoot ? choices(s.musicRoot, s.nodes, sync, s.settings, {
        audible: t => s.catalog.audible(t), bundles: s.bundles, classify: true,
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
  shortlist(index, segmentId, sync, engine) {
    const s = this.s,
      heard = new Set([segmentId]),
      offered = new Set();
    for (const entry of this.entries.slice(0, index)) {
      heard.add(entry.segmentId);
      for (const r of entry.records?.values() ?? []) if (!r.silent) heard.add(r.segment ?? r.segmentId);
      for (const [id, c] of entry.choices ?? []) offered.add(id + "|" + c.target);
    }
    const ranked = this.alternatives(sync)
      .flatMap(choice => {
        const files = s.catalog.fileChoices(segmentId, choice.target, engine?.playlistState(choice.target)).filter(file => s.catalog.audible(file.segment));
        if (!files.length) return [choice];
        return files.map(file => ({
          ...choice, id: choice.id + "/" + file.segment, file: { ...file, root: s.musicRoot },
        }));
      })
      .map((choice) => {
        const pieces = choice.file ? [choice.file.segment] : playlistPieces(choice.target, s.nodes).filter((id) => s.catalog.audible(id));
        const fresh = pieces.filter((id) => !heard.has(id)).length;
        let rank = 2;
        if (pieces.length) rank = fresh === pieces.length ? 0 : fresh ? 1 : 3;
        const previous = offered.has(choice.id + "|" + choice.target);
        const status = ["Unheard music", "Includes unheard music", "Music unknown", "Heard before"][rank];
        const leave = leaveBy(s.catalog, segmentId, choice.file?.probe ?? choice.target);
        return { ...choice, rank, previous, leave, historyLabel: status };
      })
      .sort((a, b) => a.elsewhere - b.elsewhere || a.rank - b.rank || a.previous - b.previous || b.overlap - a.overlap);
    // Configurations that share music stay: they can unlock different later choices.
    const seen = new Set();
    for (const choice of ranked) {
      const key = [choice.elsewhere, choice.rank, choice.previous, choice.file?.segment ?? choice.target].join("|");
      choice.sameMusic = seen.has(key);
      seen.add(key);
    }
    return ranked.sort((a, b) => a.elsewhere - b.elsewhere || a.rank - b.rank || a.previous - b.previous || a.sameMusic - b.sameMusic);
  }
  say(kind, text) {
    this.s.note(kind, text);
  }
}
