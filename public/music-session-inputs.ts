// The listener's Game Inputs: the situation set before the start (the start
// event, the inputs chosen and what the game fills in around them), and the
// edits made once the music plays, each a logged command at the playhead or
// held back by the listener's timing (music-session-schedule.ts). Functions
// of the session `s`.
//
// `s.chosen` is the inputs the listener has set, over the start event's own
// (`s.baseline`): what a reset goes back to and a saved log keeps as its
// setup. An edit made while the music plays sets it too, as part of the
// edit's undo step (music-session-undo.ts step()), so undoing the edit takes
// it back with the log.
import type { GameSync, Nodes } from "../src/audio/wwise.ts";
import type { MusicSession } from "./music-session.ts";
import type { SyncChange } from "./music-session-sync.ts";
import type { EngineCommand } from "./music-engine.ts";
import { MUSIC, eventEffects } from "./music-logic.ts";
import { completeSync, impliedSync, initialSync, logicOnly } from "./music-advisor.ts";
import { CONTINUE, FINISH } from "./music-session-record.ts";
import { copySync, diffSync, noChange, sameSync } from "./music-session-sync.ts";
import { inputTiming, planOf } from "./music-session-schedule.ts";
import { libraryRoute } from "./music-session-start.ts";
import { unfinish } from "./music-session-playback.ts";
import { endAudition } from "./music-session-audition.ts";

export const TIMINGS = ["now", "beat", "bar", "last"];

// ── Setup ──────────────────────────────────────────────────────────────
// Each start event's music roots, worked out once.
export function startRoots(starts: MusicSession["starts"], nodes: Nodes) {
  return new Map<number, number[]>(
    starts.map(({ id }) => [
      id,
      [...new Set(eventEffects(id, nodes).filter((e) => e.kind === "play" && MUSIC.has(nodes[e.id]?.type)).map((e) => e.id))],
    ]),
  );
}
export function setupRoots(s: MusicSession) {
  s.roots = (s.startEvent == null ? undefined : s.startRoots.get(s.startEvent)) ?? [];
  s.musicRoot = s.roots.find((r: number) => !isLogic(s, r)) ?? null;
  s.baseline = s.startEvent != null ? initialSync(s.startEvent, s.nodes, s.segments, s.media, s.settings) : { groups: {}, parameters: {} };
  s.setupState = setupSync(s);
}
export function setupSync(s: MusicSession) {
  const merged = {
    groups: { ...s.baseline.groups, ...s.chosen.groups },
    parameters: { ...s.baseline.parameters, ...s.chosen.parameters },
  };
  return complete(s, merged, Object.entries(s.chosen.groups));
}
// Fills in what the game would have set, unless that undoes a value the
// listener picked.
export function complete(s: MusicSession, sync: ReturnType<typeof copySync>, keep: [string | number, number | undefined][] = []) {
  if (s.musicRoot == null) return sync;
  const filled = copySync(completeSync(s.musicRoot, s.nodes, sync, s.settings));
  return keep.every(([g, v]) => (filled.groups[g] ?? "") === (v ?? "")) ? filled : sync;
}
export function isLogic(s: MusicSession, id: number) {
  if (!s.logic.has(id)) s.logic.set(id, logicOnly(id, s.nodes, s.segments, s.media));
  return s.logic.get(id);
}
export function setStartEvent(s: MusicSession, id: number) {
  if (id === s.startEvent) return;
  s.reset();
  s.startEvent = id;
  s.chosen = { groups: {}, parameters: {} };
  s.library = null;
  s.setupRoots();
}
// The start event and route that reach a Library piece, or null; begin()
// takes it.
export function libraryStart(s: MusicSession, segmentId: number, sync: GameSync) {
  if (!s.segments.has(segmentId) || !s.nodes[segmentId] || s.catalog.silent(segmentId)) return null;
  const implied = impliedSync(segmentId, s.nodes, sync, s.settings);
  return libraryRoute(s.nodes, s.settings, startMusic(s), segmentId, [sync, implied]);
}
// Each start event with the music root it plays, looked up as needed.
function* startMusic(s: MusicSession): Generator<[number, number | undefined]> {
  for (const [event, roots] of s.startRoots) yield [event, roots.find((id) => !isLogic(s, id))];
}

// ── Edits ──────────────────────────────────────────────────────────────
// When a change made under Game Inputs takes effect: "now", or held back
// for the next beat or bar of the piece playing, or for its last decision
// point. This transport setting is not logged. Changes already held back
// are timed again by it: made now, or held for the point it names. They
// stay the one undo step they were.
export function setInputTiming(s: MusicSession, when: string) {
  if (!TIMINGS.includes(when) || when === s.inputWhen) return;
  s.inputWhen = when;
  const h = s.queued;
  if (!h) return;
  s.safely(() => {
    endAudition(s);
    s.step("retime");
    place(s, h.diff, h.ids, h.command.gesture);
  });
}
export function setCondition(s: MusicSession, group: number, value?: number | "" | null) {
  s.safely(() => {
    const base = s.effective(),
      next = copySync(base);
    if (value != null && value !== "") next.groups[group] = value;
    else delete next.groups[group];
    const changed = complete(s, next, [[group, value === "" ? undefined : value ?? undefined]]);
    if (sameSync(changed, base)) return;
    if (s.timeline) {
      endAudition(s);
      s.step("input");
    }
    if (value != null && value !== "") s.chosen.groups[group] = value;
    else delete s.chosen.groups[group];
    if (!s.timeline) return void (s.setupState = changed);
    edit(s, diffSync(s.sync, changed), [group]);
  });
}
// `gesture`: one object for the whole of a slider drag, so it is one
// history line and one undo step.
export function setParameter(s: MusicSession, id: number, value: number | null, gesture?: { id?: number }) {
  s.safely(() => {
    const base = s.effective(),
      next = copySync(base);
    if (value == null) delete next.parameters[id];
    else next.parameters[id] = Number(value);
    // A switch driven by this parameter follows it again.
    const driven = (g: string) => s.settings.switchGroups?.[g as `${number}`]?.parameter === id;
    for (const g of Object.keys(next.groups)) if (driven(g)) delete next.groups[g];
    if (sameSync(next, base)) return;
    if (s.timeline) {
      endAudition(s);
      if (gesture) gesture.id ??= ++s.gestures;
      s.step("input", { gesture: gesture?.id });
    }
    if (value == null) delete s.chosen.parameters[id];
    else s.chosen.parameters[id] = Number(value);
    for (const g of Object.keys(s.chosen.groups)) if (driven(g)) delete s.chosen.groups[g];
    if (!s.timeline) return void (s.setupState = next);
    edit(s, diffSync(s.sync, next), [id], gesture?.id);
  });
}
// A game input at the playhead, or held back by the listener's timing
// (with whatever was already held back). One that moves the music takes
// the place of a Finish picked for the piece: the music is to go on. The
// caller has ended any audition and made the undo step.
function edit(s: MusicSession, diff: SyncChange, ids: number[], gesture?: number) {
  const was = s.schedule.held;
  place(s, diff, [...new Set([...(was?.kind === "input" ? was.ids : []), ...ids])], gesture);
}
// Makes the change `diff` (of the inputs `ids`) at the playhead, or holds
// it back by the listener's timing, in place of whatever was held back.
export function place(s: MusicSession, diff: SyncChange, ids: number[], gesture?: number) {
  const index = s.at().index,
    probe = { type: "setGameSync" as const, ...diff };
  s.schedule.release();
  if (noChange(diff)) return s.settle();
  s.schedule.giveWay(ids);
  const lead = s.entries[index];
  s.branch(s.timeline!.time);
  const e = s.entries[index],
    carry = !!e && s.selectedOf(e) === FINISH && !!planOf(s.timeline!, s.musicRoot, probe, s.timeline!.time);
  if (carry && s.finishing) unfinish(s);
  const command = { ...probe, by: "input" as const, input: ids, ...(gesture != null && { gesture }) },
    later = s.phase === "stopped" || s.finishing ? null : inputTiming(s.timeline!, s.musicRoot, s.catalog, s.inputWhen, probe);
  // Held back, it takes the Finish's place when it is made (fire()).
  if (later) s.schedule.hold({ kind: "input", ...later, diff, ids, command, ...(carry && { carry: e.index }) });
  else change(s, command, carry ? e.index : null);
  s.keepEntry(lead, index);
  s.settle();
}
// `carry`: the entry whose Finish the change takes the place of, which it
// logs a Continue for, marked as its own (carried: no line of its own, and
// it goes with the change: music-session-remove.ts). The mark names the
// command (its place in the log), so that a removal knows it from another
// input command logged at the same moment.
export function change(s: MusicSession, command: EngineCommand, carry: number | null = null) {
  s.apply(command);
  s.applied = { index: s.record!.current()?.index ?? -1, at: s.timeline!.time };
  const e = carry == null ? undefined : s.entries[carry];
  if (carry != null && e?.picked && e.pick === FINISH) s.mark({ entry: carry, id: CONTINUE, carried: true, command: s.timeline!.length - 1 });
}
// What the game does on its own, as a logged command at the playhead.
export function inject(s: MusicSession, command: EngineCommand) {
  s.safely(() => {
    if (!s.timeline) return;
    const index = s.at().index,
      lead = s.entries[index];
    s.step("game");
    s.schedule.release("pick");
    s.branch(s.timeline.time);
    s.apply({ ...command, by: "game" });
    s.keepEntry(lead, index);
    s.settle();
  });
}
