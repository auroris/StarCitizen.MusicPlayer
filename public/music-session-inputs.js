// The listener's Game Inputs: the situation set before the start (the start
// event, the inputs chosen and what the game fills in around them), and the
// edits made once the music plays, each a logged command at the playhead or
// held back by the listener's timing (music-session-schedule.js). Functions
// of the session `s`.
//
// `s.chosen` is the inputs the listener has set, over the start event's own
// (`s.baseline`): what a reset goes back to and a saved log keeps as its
// setup. An edit made while the music plays sets it too, as part of the
// edit's undo step (music-session-undo.js step()), so undoing the edit takes
// it back with the log.
import { MUSIC, eventEffects } from "./music-logic.js";
import { completeSync, impliedSync, initialSync, logicOnly } from "./music-advisor.js";
import { CONTINUE, FINISH } from "./music-session-record.js";
import { copySync, diffSync, noChange, sameSync } from "./music-session-sync.js";
import { inputTiming, planOf } from "./music-session-schedule.js";
import { libraryRoute } from "./music-session-start.js";
import { unfinish } from "./music-session-playback.js";
import { endAudition } from "./music-session-audition.js";

export const TIMINGS = ["now", "beat", "bar", "last"];

// ── Setup ──────────────────────────────────────────────────────────────
// Each start event's music roots, worked out once.
export function startRoots(starts, nodes) {
  return new Map(
    starts.map(({ id }) => [
      id,
      [...new Set(eventEffects(id, nodes).filter((e) => e.kind === "play" && MUSIC.has(nodes[e.id]?.type)).map((e) => e.id))],
    ]),
  );
}
export function setupRoots(s) {
  s.roots = s.startRoots.get(s.startEvent) ?? [];
  s.musicRoot = s.roots.find((r) => !isLogic(s, r)) ?? null;
  s.baseline = s.startEvent ? initialSync(s.startEvent, s.nodes, s.segments, s.media, s.settings) : { groups: {}, parameters: {} };
  s.setupState = setupSync(s);
}
export function setupSync(s) {
  const merged = {
    groups: { ...s.baseline.groups, ...s.chosen.groups },
    parameters: { ...s.baseline.parameters, ...s.chosen.parameters },
  };
  return complete(s, merged, Object.entries(s.chosen.groups));
}
// Fills in what the game would have set, unless that undoes a value the
// listener picked.
export function complete(s, sync, keep = []) {
  if (!s.musicRoot) return sync;
  const filled = completeSync(s.musicRoot, s.nodes, sync, s.settings);
  return keep.every(([g, v]) => (filled.groups[g] ?? "") === (v ?? "")) ? filled : sync;
}
export function isLogic(s, id) {
  if (!s.logic.has(id)) s.logic.set(id, logicOnly(id, s.nodes, s.segments, s.media));
  return s.logic.get(id);
}
export function setStartEvent(s, id) {
  if (id === s.startEvent) return;
  s.reset();
  s.startEvent = id;
  s.chosen = { groups: {}, parameters: {} };
  s.library = null;
  s.setupRoots();
}
// The start event and route that reach a Library piece, or null; begin()
// takes it.
export function libraryStart(s, segmentId, sync) {
  if (!s.segments.has(segmentId) || !s.nodes[segmentId] || s.catalog.silent(segmentId)) return null;
  const implied = impliedSync(segmentId, s.nodes, sync, s.settings);
  return libraryRoute(s.nodes, s.settings, startMusic(s), segmentId, [sync, implied]);
}
// Each start event with the music root it plays, looked up as needed.
function* startMusic(s) {
  for (const [event, roots] of s.startRoots) yield [event, roots.find((id) => !isLogic(s, id))];
}

// ── Edits ──────────────────────────────────────────────────────────────
// When a change made under Game Inputs takes effect: "now", or held back
// for the next beat or bar of the piece playing, or for its last decision
// point. This transport setting is not logged. Changes already held back
// are timed again by it: made now, or held for the point it names. They
// stay the one undo step they were.
export function setInputTiming(s, when) {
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
export function setCondition(s, group, value) {
  s.safely(() => {
    const base = s.effective(),
      next = copySync(base);
    if (value) next.groups[group] = value;
    else delete next.groups[group];
    const changed = complete(s, next, [[group, value || undefined]]);
    if (sameSync(changed, base)) return;
    if (s.timeline) {
      endAudition(s);
      s.step("input");
    }
    if (value) s.chosen.groups[group] = value;
    else delete s.chosen.groups[group];
    if (!s.timeline) return void (s.setupState = changed);
    edit(s, diffSync(s.sync, changed), [group]);
  });
}
// `gesture`: one object for the whole of a slider drag, so it is one
// history line and one undo step.
export function setParameter(s, id, value, gesture) {
  s.safely(() => {
    const base = s.effective(),
      next = copySync(base);
    if (value == null) delete next.parameters[id];
    else next.parameters[id] = Number(value);
    // A switch driven by this parameter follows it again.
    const driven = (g) => s.settings.switchGroups?.[g]?.parameter === id;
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
function edit(s, diff, ids, gesture) {
  const was = s.schedule.held;
  place(s, diff, [...new Set([...(was?.kind === "input" ? was.ids : []), ...ids])], gesture);
}
// Makes the change `diff` (of the inputs `ids`) at the playhead, or holds
// it back by the listener's timing, in place of whatever was held back.
export function place(s, diff, ids, gesture) {
  const index = s.at().index,
    probe = { type: "setGameSync", ...diff };
  s.schedule.release();
  if (noChange(diff)) return s.settle();
  s.schedule.giveWay(ids);
  const lead = s.entries[index];
  s.branch(s.timeline.time);
  const e = s.entries[index],
    carry = !!e && s.selectedOf(e) === FINISH && !!planOf(s.timeline, s.musicRoot, probe, s.timeline.time);
  if (carry && s.finishing) unfinish(s);
  const command = { ...probe, by: "input", input: ids, ...(gesture != null && { gesture }) },
    later = s.phase === "stopped" || s.finishing ? null : inputTiming(s.timeline, s.musicRoot, s.catalog, s.inputWhen, probe);
  // Held back, it takes the Finish's place when it is made (fire()).
  if (later) s.schedule.hold({ kind: "input", ...later, diff, ids, command, ...(carry && { carry: e.index }) });
  else change(s, command, carry ? e.index : null);
  s.keepEntry(lead, index);
  s.settle();
}
// `carry`: the entry whose Finish the change takes the place of, which it
// logs a Continue for, marked as its own (carried: no line of its own, and
// it goes with the change: music-session-remove.js). The mark names the
// command (its place in the log), so that a removal knows it from another
// input command logged at the same moment.
export function change(s, command, carry = null) {
  s.apply(command);
  s.applied = { index: s.record.current()?.index ?? -1, at: s.timeline.time };
  const e = s.entries[carry];
  if (e?.picked && e.pick === FINISH) s.mark({ entry: carry, id: CONTINUE, carried: true, command: s.timeline.length - 1 });
}
// What the game does on its own, as a logged command at the playhead.
export function inject(s, command) {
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
