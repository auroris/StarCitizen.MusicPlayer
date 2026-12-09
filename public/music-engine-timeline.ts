// A replayable run of the music engine: a seed and an ordered log of
// timestamped commands, with engine snapshots kept as a seek accelerator.
// The engine state at any time is the seed plus the commands up to it, so
// seek(t) restores the nearest snapshot at or before t and re-applies the
// logged commands from there. Not part of the Wwise runtime (see the header
// of music-engine.ts).
//
//   new MusicTimeline({ nodes, segments, media, settings | catalog, seed,
//                       commands?, interval? })
//   time, seed, commands (copies), engine (the engine at `time`; read only)
//   next()            time of the next thing to process: a logged command or
//                     an internal event, or null
//   step()            processes it: { at, command, index, notes } for a
//                     command (`index` its place in the log; a logged command
//                     at t comes before events at t), else { at, notes } for
//                     the batch of events at `at`
//   advance(to)       processes every logged command at or before `to` and
//                     every event before it, sets time = to; returns notes
//   seek(t)           the state at t: logged commands at or before t applied,
//                     events before t processed (forwards or backwards)
//   command(cmd)      appends cmd at the current time and applies it; only at
//                     the end of the log. Returns its notifications.
//   truncate(t)       drops logged commands after t (a branch); the timeline
//                     moves back to t if it was later
//   stateAt(t)        a separate engine at t; this timeline does not move
//   preview(extra?, options?)   engine.preview() with the logged commands
//                     still ahead included
//   mark()            keeps a snapshot of the current state
//   toJSON()          { seed, commands }
import type { GameSyncSettings, Media, Segment } from "../types/catalog.d.ts";
import type { Nodes } from "../src/audio/wwise.ts";
import { MusicEngine, RATE, type EngineState, type LoggedCommand, type EngineCommand, type PreviewOptions } from "./music-engine.ts";
import { Catalog } from "./music-engine-catalog.ts";

export class MusicTimeline {
  catalog: Catalog;
  seed: number;
  log: LoggedCommand[];
  interval: number;
  engine: MusicEngine;
  applied: number;
  snaps: { time: number; applied: number; state: EngineState }[];

  constructor({ catalog, nodes, segments, media, settings, seed = 0, commands = [], interval = 10 * RATE }: { catalog?: Catalog; nodes?: Nodes; segments?: Map<number, Segment>; media?: Record<number, Media>; settings?: Partial<GameSyncSettings>; seed?: number; commands?: LoggedCommand[]; interval?: number }) {
    this.catalog = catalog ?? new Catalog({ nodes, segments, media, settings });
    this.seed = seed >>> 0;
    this.log = [];
    this.interval = interval;
    for (const c of commands) {
      if (!Number.isInteger(c.at) || c.at < (this.log.at(-1)?.at ?? 0)) throw RangeError("Logged commands must be in time order");
      this.log.push(structuredClone(c));
    }
    this.engine = new MusicEngine({ catalog: this.catalog, seed: this.seed });
    this.applied = 0;
    this.snaps = [{ time: 0, applied: 0, state: this.engine.snapshot() }];
  }
  get time() {
    return this.engine.time;
  }
  get commands() {
    return structuredClone(this.log);
  }
  get length() {
    return this.log.length;
  }
  next() {
    const c = this.log[this.applied],
      t = this.engine.nextEventTime();
    if (c && (t == null || c.at <= t)) return c.at;
    return t;
  }
  step() {
    const c = this.log[this.applied],
      t = this.engine.nextEventTime();
    let out;
    if (c && (t == null || c.at <= t)) {
      this.applied++;
      this.engine.command(c);
      out = { at: c.at, command: c, index: this.applied - 1, notes: this.engine.take() };
    } else if (t != null) out = { at: t, notes: this.engine.advance(t + 1) };
    else return null;
    this.keep();
    return out;
  }
  advance(to: number) {
    if (!Number.isInteger(to)) throw TypeError("advance() takes integer samples");
    const notes = [];
    for (;;) {
      const c = this.log[this.applied],
        t = this.engine.nextEventTime();
      if (c && c.at <= to && (t == null || c.at <= t)) notes.push(...this.step()!.notes);
      else if (t != null && t < to) notes.push(...this.step()!.notes);
      else break;
    }
    if (to > this.engine.time) notes.push(...this.engine.advance(to));
    return notes;
  }
  seek(t: number) {
    t = Math.max(0, t);
    if (t < this.engine.time || this.applied > this.log.length) this.engine = this.restore(t);
    this.advance(Math.max(t, this.engine.time));
    this.engine.take();
    return this;
  }
  restore(t: number) {
    const snap = this.snaps.findLast(s => s.time <= t)!;
    this.applied = snap.applied;
    return new MusicEngine({ catalog: this.catalog }).restore(snap.state);
  }
  stateAt(t: number) {
    const saved = { engine: this.engine, applied: this.applied };
    try {
      this.engine = t < this.engine.time ? this.restore(t) : this.engine.fork();
      this.advance(t);
      this.engine.take();
      return this.engine;
    } finally {
      Object.assign(this, saved);
    }
  }
  command(cmd: EngineCommand) {
    if (this.applied < this.log.length) throw Error("Commands can only be appended at the end of the log");
    const c = { ...structuredClone(cmd), at: this.engine.time };
    // Snapshots a look ahead (stateAt) left past this point predate the command.
    this.snaps = this.snaps.filter((s) => s.time <= c.at);
    this.log.push(c);
    this.applied++;
    this.engine.command(c);
    return this.engine.take();
  }
  truncate(t: number) {
    this.log = this.log.filter((c) => c.at <= t);
    this.snaps = this.snaps.filter((s) => s.time <= t && s.applied <= this.log.length);
    if (this.engine.time > t || this.applied > this.log.length) this.seek(t);
  }
  preview(extra: EngineCommand[] = [], options: PreviewOptions = {}) {
    const ahead = this.log.slice(this.applied).filter((c) => options.until == null || c.at <= options.until);
    return this.engine.preview([...ahead, ...extra], options);
  }
  mark() {
    const last = this.snaps.at(-1)!;
    if (last.time === this.engine.time && last.applied === this.applied) return;
    this.snaps.push({ time: this.engine.time, applied: this.applied, state: this.engine.snapshot() });
    this.snaps.sort((a, b) => a.time - b.time || a.applied - b.applied);
    // Keep the starting state and thin older checkpoints. The command log
    // replays exactly between the surviving checkpoints.
    if (this.snaps.length > 512)
      this.snaps = this.snaps.filter((_, index) => index >= 256 || index % 2 === 0);
  }
  keep() {
    const last = this.snaps.at(-1)!;
    if (this.engine.time >= last.time + this.interval) this.mark();
  }
  toJSON() {
    return { seed: this.seed, commands: this.commands };
  }
}
