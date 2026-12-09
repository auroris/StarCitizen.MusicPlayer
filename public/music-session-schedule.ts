import type { MusicTimeline } from "./music-engine-timeline.ts";
import type { EngineCommand, EngineNote } from "./music-engine.ts";
import type { SessionEntry } from "../types/music-session.d.ts";
import type { SyncState, SyncChange } from "./music-session-sync.ts";

import type { Catalog } from "./music-engine-catalog.ts";
// Scheduled changes: what the session will do itself at a known simulation
// time, instead of at the playhead now. One shape for three kinds:
//   { kind, at, heard, command, ... }
//     at       when the session makes the change (the run loop fires it,
//              inside a Finish too)
//     heard    when the listener hears it: where its transition lands, or
//              the point itself for a change that only alters the mix
//     command  the logged command it makes, as previews run it
//   "pick"   a way on held back for the last decision point of its piece
//            (entry, option). It belongs to its entry: when the music has
//            left that entry it goes.
//   "input"  Game Input changes held back for the next beat, bar or last
//            decision point (diff, ids: the inputs shown as waiting). A
//            further change merges into it. One that takes the place of a
//            Finish picked for its piece names that entry (carry): it
//            logs the Continue when it is made, and until then the piece
//            goes on as if it had.
//   "keep"   a start setting set again where start-up changes it. A newer
//            edit of the same group takes its place.
// The listener holds back at most one change, a pick or inputs: the next
// one, or any move of the playhead, takes its place. Kept start settings
// stay until they are made or give way. The timing searches below find `at`
// and `heard` by previewing the change at different times.
import { MARGIN } from "./music-engine.ts";
import { applySync } from "./music-session-sync.ts";

export type ScheduledCommand = Extract<EngineCommand, { type: "setGameSync" }>;
type ChangeBase = { at: number; command: ScheduledCommand };
export type ScheduleChange = ChangeBase & (
  {kind: "pick"; entry: number; option: string; heard: number} |
  {kind: "input"; carry?: number; ids: number[]; heard: number; diff: SyncChange} |
  {kind: "keep"}
);
type Plan = Extract<EngineNote, { kind: "transitionPlanned" }>;
type PlanAt = (time: number) => Plan | null;
const FINE = 1; // a held-back change is timed to the sample, so it lands on its point
const byTime = (a: ChangeBase, b: ChangeBase) => a.at - b.at;

export class Schedule {
  changes: ScheduleChange[];

  constructor(changes: ScheduleChange[] = []) {
    this.changes = [...changes].sort(byTime);
  }
  // The listener's change held back, or null.
  get held() {
    return this.changes.find(c => c.kind !== "keep") ?? null;
  }
  hold(change: ScheduleChange) {
    this.release();
    // Ahead of a kept setting due at the same moment.
    this.changes = [change, ...this.changes].sort(byTime);
  }
  // Drops the listener's change (only if it is of `kind`, when given).
  release(kind?: ScheduleChange["kind"]) {
    const h = this.held;
    if (h && (!kind || h.kind === kind)) this.take(h);
  }
  take(change: ScheduleChange) {
    this.changes = this.changes.filter(c => c !== change);
  }
  // Kept start settings give way to a newer value of the same group.
  giveWay(ids: number[]) {
    this.changes = this.changes.flatMap<ScheduleChange>(c => {
      if (c.kind !== "keep") return [c];
      const groups = Object.entries(c.command.groups ?? {}).filter(([g]) => !ids.some(id => String(id) === g));
      return groups.length ? [{ ...c, command: { ...c.command, groups: Object.fromEntries(groups) } }] : [];
    });
  }
  // The next change due, once a pick for an entry the music has left
  // (`current` is the entry playing) has gone.
  next(current: Pick<SessionEntry, "index"> | null) {
    const h = this.held;
    if (h?.kind === "pick" && current?.index !== h.entry) this.take(h);
    return this.changes[0] ?? null;
  }
  // The option held back for an entry, or null.
  pickFor(index: number) {
    const h = this.held;
    return h?.kind === "pick" && h.entry === index ? h.option : null;
  }
  // Whether the inputs held back take the place of entry `index`'s Finish.
  carries(index: number) {
    const h = this.held;
    return h?.kind === "input" && h.carry === index;
  }
  // The inputs whose change is held back.
  waiting() {
    const h = this.held;
    return new Set(h?.kind === "input" ? h.ids : []);
  }
  // `sync` as it will stand once the inputs held back are changed.
  over(sync: SyncState) {
    const h = this.held;
    return h?.kind === "input" ? applySync(sync, h.diff) : sync;
  }
  // The changes due before `until`, as commands a preview can run.
  preview(until = Infinity, now = 0) {
    return this.changes.filter(c => c.at >= now && c.at < until).map(c => ({ ...c.command, at: c.at }));
  }
  saved() {
    return structuredClone(this.changes);
  }
}

// A way on (an option of entry `e`) as the command that takes it.
export const pickCommand = (e: SessionEntry, id: string): ScheduledCommand => {
  const choice = e.choices.get(id)!;
  return {
    type: "setGameSync",
    ...(choice.inputs ?? { groups: Object.fromEntries(choice.changes) }),
    ...(choice.file && { playlistPick: choice.file }),
    by: "pick",
    entry: e.index,
    option: id,
  };
};

// Timing
// The transition a change made at t would plan on the music lane `root`
// (where it is heard: `boundary`), or null when it plans none.
export function planOf(tl: MusicTimeline, root: number | null, command: ScheduledCommand, t: number): Plan | null {
  const commands = [{ ...command, at: t }];
  const preview = tl.preview(commands, { until: t + 1 });
  const planned = (n: ReturnType<MusicTimeline["preview"]>["notes"][number]): n is Plan => n.kind === "transitionPlanned" && n.root === root;
  const immediate = preview.notes.findLast((n): n is Plan => planned(n) && n.at === t);
  if (immediate || !command.parameters) return immediate ?? null;
  // A slider can plan the transition when its glide crosses a switch threshold.
  const ends = Object.keys(command.parameters).map(id => preview.sync?.glides?.[id]?.end ?? t);
  const until = Math.max(t, ...ends);
  if (until <= t) return null;
  // A rising glide crosses a threshold it ends on at its last sample: until + 1.
  return tl.preview(commands, { until: until + 1, stop: n => planned(n) && n.at > t }).notes.find((n): n is Plan => planned(n) && n.at > t) ?? null;
}

// A timing search previews one command against one unchanged timeline.
function probes(tl: MusicTimeline, root: number | null, command: ScheduledCommand) {
  const plans = new Map<number, Plan | null>();
  return (t: number) => {
    if (!plans.has(t)) plans.set(t, planOf(tl, root, command, t));
    return plans.get(t)!;
  };
}

// The last moment a change can be made and still be heard by `limit`,
// with the transition it then plans; null when now is already too late.
export function lastPlan(tl: MusicTimeline, root: number | null, command: ScheduledCommand, limit: number) {
  return lastBefore(tl.time, limit, probes(tl, root, command));
}

function lastBefore(now: number, limit: number, planAt: PlanAt) {
  const ok = (t: number) => {
    const p = planAt(t);
    return p && p.boundary <= limit ? p : null;
  };
  let lo = now,
    hi = limit,
    plan = ok(lo);
  if (!plan) return null;
  const top = hi > lo ? ok(hi) : null;
  if (top) return { at: hi, plan: top };
  // syncPoint searches from the command time plus MARGIN. When the
  // limit is itself a valid point, check its exact cutoff directly.
  const cutoff = limit - MARGIN;
  if (cutoff > lo && cutoff < hi) {
    const candidate = ok(cutoff);
    if (candidate && !ok(cutoff + 1)) return { at: cutoff, plan: candidate };
    if (candidate) [lo, plan] = [cutoff, candidate];
    else hi = cutoff;
  }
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
// point as it gets, so its audio has its usual time to load. { at, heard },
// or null when waiting gains nothing.
export function latest(tl: MusicTimeline, root: number | null, command: ScheduledCommand, limit: number) {
  return latestBefore(tl.time, limit, probes(tl, root, command));
}

function latestBefore(now: number, limit: number, planAt: PlanAt) {
  const last = lastBefore(now, limit, planAt);
  if (!last) return null;
  const B = last.plan.boundary;
  // Usually the commit itself lands on the desired boundary. In that case
  // it is already the answer and no second timing search is needed.
  const commit = Math.max(now, Math.min(last.at, last.plan.commitAt));
  if (commit > now && planAt(commit)?.boundary === B)
    return { at: commit, heard: B };
  // An immediate transition often lands on B at just one sample. Check
  // its predecessor before bisecting the entire remaining piece.
  if (last.plan.sync === "Immediate" && last.at > now && planAt(now)?.boundary !== B &&
      (planAt(last.at - 1)?.boundary ?? -Infinity) < B)
    return { at: last.at, heard: B };
  let a = now,
    b = last.at;
  if (planAt(a)?.boundary === B) b = a;
  while (b - a > FINE) {
    const mid = Math.floor((a + b) / 2);
    if ((planAt(mid)?.boundary ?? -Infinity) >= B) b = mid;
    else a = mid;
  }
  const at = Math.max(b, Math.min(last.at, last.plan.commitAt));
  return at > now ? { at, heard: B } : null;
}

// When to make a Game Input change so it is heard at the point `when`
// names ("beat", "bar", "last"; "now" never waits): { at, heard }, or null
// for now. A change that moves the music is timed so its transition lands
// there; one that only changes the mix is made on the point itself.
//   A transition too slow for the next line (it is heard only after its
//   destination's lead-in, say) is timed for the first line it can reach.
//   One whose rule waits for a point of its own, which no waiting moves onto
//   a line, is made now; so is any that the piece playing has no line left
//   for (the music is already on its way elsewhere).
export function inputTiming(tl: MusicTimeline, root: number | null, catalog: Catalog, when: string, command: ScheduledCommand) {
  const now = tl.time,
    lane = tl.engine.lanes().find(l => l.root === root),
    v = lane?.cur ? tl.engine.voices().find(x => x.id === lane.cur) : null;
  if (when === "now" || v?.kind !== "segment") return null;
  const limit = Math.min(v.exitAt, v.stopAt),
    barAt = v.origin + catalog.segment(v.segment).entry;
  // The first point at or after `from`: the piece's last at the latest.
  const pointFrom = (from: number) =>
    when === "last" ? limit : Math.min(limit, catalog.gridPoint(v.segment, when === "beat" ? "NextBeat" : "NextBar", barAt, Math.max(from, v.entryAt)));
  const point = pointFrom(now + MARGIN);
  if (point <= now) return null;
  const planAt = probes(tl, root, command);
  const plan = planAt(now);
  if (!plan) return { at: point, heard: point };
  if (plan.boundary < point) return latestBefore(now, point, planAt);
  const reach = pointFrom(plan.boundary);
  if (plan.boundary >= reach) return null;
  const found = latestBefore(now, reach, planAt);
  return found?.heard === reach ? found : null;
}
