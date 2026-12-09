// Starting the music: the start event's commands, the game's start-up logic
// answered so the listener's start settings hold, and where a Library
// handoff's piece comes up. Each start is simulated without audio.
//   start: { catalog, nodes, event, root }: the start event and the music
//   root it plays (not a silent logic controller).
import type { GameSyncSettings } from "../types/catalog.d.ts";
import type { GameSync, Nodes } from "../src/audio/wwise.ts";
import type { Catalog } from "./music-engine-catalog.ts";
import { fromMs, RATE, type EngineNote, type EngineCommand } from "./music-engine.ts";
import { MusicTimeline } from "./music-engine-timeline.ts";
import { eventEffects, playlistContains, resolve } from "./music-logic.ts";

const SEEDS = 8, // seeds tried for a Library handoff
  SEARCH = 20 * 60 * RATE, // how far each is simulated looking for the piece
  STARTUP = 2 * RATE, // how long the game's start-up logic is answered, at least
  SETTLE = 20 * RATE, // and at most, where the start settings take longer to settle
  KEEPS = 16; // at most this many answers

// The start event, then the start settings in the same batch so they win
// over its immediate actions; its delayed actions are the game's.
export function startCommands(event: number, sync: GameSync) {
  return [
    { type: "postEvent" as const, event, by: "start" as const },
    { type: "setGameSync", groups: { ...sync.groups }, parameters: { ...sync.parameters }, by: "start" },
  ] as const;
}

// The game's start-up logic (the start event's delayed actions, the logic
// controllers' opening cues) puts the music where a game begins, which
// would undo the values the listener set for the start (`mine`: the groups
// they set). Those describe the situation to play, so they are set again:
// { keeps, hidden }, keeps being scheduled changes of kind "keep".
//   Usually each value is set again the moment start-up changes it, before
//   the music has moved (hidden: null). Where start-up moves the music
//   sooner than that, it is left to finish, the values are set again once,
//   and playback begins where they are first heard: `hidden` is the time
//   before which nothing is played.
//   Start-up lasts until the start settings have settled: a parameter set at
//   the start glides to its value by its authored ramp, and a logic
//   controller that follows it moves at its own next point, where its opening
//   cue may set a group. Both are answered like the rest (settle()).
type Start = { catalog: Catalog; nodes: Nodes; event: number; root: number | null };
type StartCommands = ReturnType<typeof startCommands>;
export function startPlan(start: Start, seed: number, commands: StartCommands, mine: Record<number, number>) {
  const sync: Record<string, number> = commands[1].groups,
    want = Object.entries(sync).filter(([g, v]) => v != null && Object.hasOwn(mine, g)),
    plain = { keeps: [], hidden: null };
  if (!want.length) return plain;
  const late = Math.max(0, ...eventEffects(start.event, start.nodes).map((e) => e.delayMs || 0)),
    least = Math.max(STARTUP, fromMs(late) + STARTUP / 4),
    onMusic = (kind: "transitionCommitted" | "transitionPlanned") => (n: EngineNote) => n.kind === kind && n.root === start.root;
  const run = () => {
    const tl = new MusicTimeline({ catalog: start.catalog, seed });
    for (const c of commands) tl.command(c);
    return tl;
  };
  const undone = (tl: MusicTimeline) => {
    const now = tl.engine.gameSync().groups,
      groups = want.filter(([g, v]) => now[g] !== v);
    return groups.length ? { type: "setGameSync" as const, groups: Object.fromEntries(groups), by: "keep" as const } : null;
  };
  // When start-up is over, `until` or later: once no parameter is still
  // gliding and no lane but the music's has a transition planned (with time
  // for the cues of the piece it moves to), SETTLE at most.
  const settle = (tl: MusicTimeline, until: number) => {
    const glides = Object.values(tl.engine.gameSync().glides ?? {}).map((g) => g.end),
      moves = tl.engine.lanes().filter((l) => l.root !== start.root && l.pending).map((l) => l.pending!.boundary + STARTUP / 4);
    return Math.max(until, Math.min(SETTLE, Math.max(0, ...glides, ...moves)));
  };
  let tl = run(),
    moved = false,
    until = settle(tl, least);
  const keeps = [],
    saw = (notes: EngineNote[]) => (moved ||= notes.some(onMusic("transitionCommitted")));
  for (let t; !moved && (t = tl.next()) != null && t <= until; until = settle(tl, until)) {
    saw(tl.step()!.notes);
    const command = undone(tl);
    if (!command) continue;
    if (keeps.length >= KEEPS) moved = true;
    else {
      saw(tl.command(command));
      keeps.push({ kind: "keep" as const, at: tl.time, command });
    }
  }
  if (!moved) return { keeps, hidden: null };
  tl = run();
  until = settle(tl, least);
  for (;;) {
    tl.advance(until);
    const later = settle(tl, until);
    if (later === until) break;
    until = later;
  }
  const command = undone(tl);
  if (!command) return plain;
  const heard = tl.command(command).some(onMusic("transitionPlanned"));
  return { keeps: [{ kind: "keep" as const, at: until, command }], hidden: heard ? until : null };
}

// The audio start and entry notification can occur in either order.
// Where a start is first heard: the piece `target` (a Library handoff's), or
// the first piece after a hidden start-up. { at, entered, segment, first }
// or null: `at` where its audio starts (its pre-entry), `entered` where it
// enters (its entry cue), `segment` the piece.
export function arrival(start: Start, seed: number, commands: StartCommands, plan: ReturnType<typeof startPlan>, target: number | null = null) {
  const entering = (n: EngineNote): n is Extract<EngineNote, { kind: "pieceEntered" }> => n.kind === "pieceEntered" && n.root === start.root && n.voiceKind === "segment",
    hit = (n: EngineNote): n is Extract<EngineNote, { kind: "pieceEntered" }> => entering(n) && (target == null || n.segment === target) && (plan.hidden == null || n.at >= plan.hidden);
  const tl = new MusicTimeline({
    catalog: start.catalog,
    seed,
    commands: [...commands.map((c) => ({ ...c, at: 0 })), ...plan.keeps.map((d) => ({ ...d.command, at: d.at }))],
  });
  const p = tl.preview([], { until: (plan.hidden ?? 0) + SEARCH, stop: hit }),
    n = p.notes.find(hit);
  if (!n) return null;
  return {
    at: p.voices.find(x => x.id === n.voice)!.start,
    entered: n.at,
    segment: n.segment,
    first: !p.notes.some((x) => entering(x) && x !== n),
  };
}

// A Library handoff starts where the chosen piece comes up: each seed is
// simulated and the soonest wins. { seed, plan, at, entered, segment }, or { seed,
// plan, missed } when it never comes up and the music plays from the top.
export function handoffStart(start: Start, seed0: number, commands: StartCommands, mine: Record<number, number>, target: number) {
  let best = null;
  for (let k = 0; k < SEEDS; k++) {
    const seed = (seed0 + k) >>> 0,
      plan = startPlan(start, seed, commands, mine),
      a = arrival(start, seed, commands, plan, target);
    if (!a) continue;
    if (!best || a.at < best.at) best = { seed, plan, at: a.at, entered: a.entered, segment: a.segment };
    if (a.first) break;
  }
  if (best) return best;
  // From the top: start-up is heard, so nothing of it may be hidden.
  const plan = startPlan(start, seed0, commands, mine);
  return { seed: seed0, missed: true as const, plan: plan.hidden == null ? plan : { keeps: [], hidden: null } };
}

// The start event whose music reaches a Library piece under `sync` or the
// situation it implies, with the route there; null when none does.
// `starts`: [event, music root] pairs.
export function libraryRoute(nodes: Nodes, settings: Partial<GameSyncSettings>, starts: Iterable<[number, number | undefined]>, segmentId: number, syncs: GameSync[]) {
  for (const [event, root] of starts) {
    if (root == null) continue;
    for (const state of syncs) {
      const route = resolve(root, nodes, state, settings);
      if (route.target === segmentId || (route.target != null && playlistContains(nodes[route.target], segmentId))) return { event, segmentId, ...route };
    }
  }
  return null;
}
