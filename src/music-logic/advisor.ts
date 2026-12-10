// Listener-side reading of the music model, and Star Citizen specifics: names
// for groups and values, the conditions and choices the Music Logic view
// offers, sync values that reach a chosen piece, CIG's silent logic
// controllers, setup events, scope selectors and the global start event.
// None of this is something Wwise itself does; that lives in music-logic.ts.
import type { PlayableSegment } from "../../types/player.d.ts";
import type { DecisionNode, GameSyncSettings, Media, Segment, WwiseObject } from "../../types/catalog.d.ts";
import type { GameSync, Nodes } from "../audio/wwise.ts";
import type { LiveCondition } from "../../types/live.d.ts";
import { applySync, copySync } from "./session/sync.ts";
import { NONE, ancestors, groupValue, list, parameterValue, syncDb } from "../audio/wwise.ts";
import { valueLabel } from "../catalog/value-names.ts";
import {
  MUSIC,
  PLAYLIST,
  SWITCH,
  applyEffects,
  branch,
  createPlaylist,
  eventCues,
  eventEffects,
  groupsOf,
  resolve,
  silentTracks,
} from "./model.ts";

// How much of a piece the game's values silence: everything (a volume on its
// lineage is at the floor), or some of the layers that have audio.
const SILENT = -90;
export function silenceAt(segment: PlayableSegment, nodes: Nodes, sync: GameSync, settings?: Partial<GameSyncSettings>) {
  const playing = (segment?.tracks ?? []).filter((t) => t.clips.length),
    lineage = ancestors(segment.id, nodes).reduce((sum, id) => sum + syncDb(id, nodes, sync, settings), 0);
  return {
    silenced: lineage <= SILENT,
    silent: playing.filter((t) => syncDb(t.id, nodes, sync, settings) <= SILENT).length,
    total: playing.length,
  };
}
export const silenceNote = (s: ReturnType<typeof silenceAt>, what = "cue") =>
  s.silenced
    ? "The game silences this " + what + " at these values."
    : s.silent
      ? s.silent + " of " + s.total + " layers silent at these values"
      : "";

export function groupName(id: number | string, settings?: Partial<GameSyncSettings>) {
  const name = settings?.names?.[id as number];
  return name ? valueLabel(name, "") : "Group " + id;
}
export function valueName(value: number | null, group: number | string, settings?: Partial<GameSyncSettings>) {
  const name = value == null ? undefined : settings?.names?.[value];
  if (name) return valueLabel(name, settings?.names?.[group as number] ?? "");
  return value === NONE ? "None" : "Value " + value;
}

const levelKeys = new WeakMap<WwiseObject, Set<number>[]>();
// The values a container's tree tests at one level, "0" left out.
function keysAt(node: WwiseObject, depth: number) {
  if (!levelKeys.has(node)) {
    const levels: Set<number>[] = [];
    const walk = (x: DecisionNode, d: number) => {
      for (const o of list(x.pNodes?.Node)) {
        if (o.key !== 0) (levels[d] ??= new Set()).add(o.key);
        walk(o, d + 1);
      }
    };
    const root = list(node.AkDecisionTree?.pNodes?.Node)[0];
    if (root) walk(root, 0);
    levelKeys.set(node, levels);
  }
  return levelKeys.get(node)![depth] ?? new Set<number>();
}
type TreeRow = { node: number; values: number[] };
const rowsOf = new WeakMap<WwiseObject, TreeRow[]>();
export function treeRows(node: WwiseObject) {
  const known = rowsOf.get(node);
  if (known) return known;
  const rows: TreeRow[] = [];
  const walk = (x: DecisionNode, values: number[]) => {
    for (const o of list(x.pNodes?.Node)) {
      if (o.audioNodeId !== undefined)
        rows.push({ node: o.audioNodeId, values: [...values, o.key] });
      walk(o, [...values, o.key]);
    }
  };
  const root = list(node?.AkDecisionTree?.pNodes?.Node)[0];
  if (root) walk(root, []);
  rowsOf.set(node, rows);
  return rows;
}

export function conditions(rootIds: number | number[], nodes: Nodes, sync: GameSync, settings?: Partial<GameSyncSettings>) {
  const out: (Omit<LiveCondition, "waiting"> & {kind: string; depth: number; container: number})[] = [],
    seen = new Set();
  for (const root of list(rootIds))
    resolve(root, nodes, sync, settings).steps.forEach((step, depth) => {
      const node = nodes[step.container],
        args = list(node.pArguments?.AkGameSync);
      args.forEach((arg, level) => {
        const id = arg.ulGroup;
        if (seen.has(id)) return;
        seen.add(id);
        const value =
          sync?.groups?.[id] ??
          (settings?.switchGroups?.[id] ? groupValue(id, sync, settings) : "");
        out.push({
          id,
          name: groupName(id, settings),
          kind: arg.eGroupType?.label === "State" ? "State" : "Switch",
          value,
          valueName: value !== "" ? valueName(value, id, settings) : "",
          options: [...keysAt(node, level)]
            .map((v) => ({ id: v, name: valueName(v, id, settings) }))
            .sort((a, b) => a.name.localeCompare(b.name)),
          depth,
          container: step.container,
          relevant: true,
        });
      });
    });
  return out;
}

const withGroup = (sync: GameSync, group: number, value: number) => ({
  ...sync,
  groups: { ...sync?.groups, [group]: value },
});

// Selector values below a node depend only on the immutable catalog. Build each
// requested closure independently so shared descendants and cycles stay complete.
const subtreeValues = new WeakMap<Nodes, Map<number, Set<string>>>();
function under(id: number, nodes: Nodes) {
  let cache = subtreeValues.get(nodes);
  if (!cache) subtreeValues.set(nodes, cache = new Map());
  let found = cache.get(id);
  if (found) return found;
  found = new Set<string>();
  const seen = new Set<number>(), pending = [id];
  while (pending.length) {
    const next = pending.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    const node = nodes[next];
    if (node?.type !== SWITCH) continue;
    const groups = groupsOf(node);
    for (const row of treeRows(node)) {
      row.values.forEach((key,level) => found.add(groups[level] + "=" + key));
      pending.push(row.node);
    }
  }
  cache.set(id,found);
  return found;
}

// Fills in groups the game has not set until resolving from `rootId` reaches
// something to play: the current branch where it leads somewhere, else the
// first tree row that does. Values `sync` already holds are only overridden
// when no other way works. Returns `sync` unchanged when nothing works.
export function completeSync(rootId: number, nodes: Nodes, sync: GameSync, settings?: Partial<GameSyncSettings>, { audible }: { audible?: (id: number) => boolean } = {}) {
  const known = (id: number) =>
      Object.entries(sync?.groups ?? {}).filter(([g, v]) =>
        under(id,nodes).has(g + "=" + v),
      ).length,
    playable = (s: GameSync) => {
      const target = resolve(rootId, nodes, s, settings).target;
      return target != null && (!audible || audible(target));
    };
  function search(id: number, s: GameSync, strict: boolean, tried: Set<number>): GameSync | null {
    const node = nodes[id];
    if (node?.type !== SWITCH) return playable(s) ? s : null;
    if (tried.has(id)) return null;
    const path = new Set(tried).add(id);
    const current = branch(id, nodes, s, settings);
    if (current && current.child !== 0) {
      const done = search(current.child, s, strict, path);
      if (done) return done;
    }
    const groups = groupsOf(node);
    const options = treeRows(node)
      .filter((row) => row.node !== 0 && row.node !== current?.child)
      .map((row) => {
        const set = { ...s.groups };
        let overrides = 0;
        row.values.forEach((key: number, level: number) => {
          if (key === 0 || set[groups[level]] === key) return;
          if (set[groups[level]] !== undefined) overrides++;
          set[groups[level]] = key;
        });
        return { row, overrides, next: { ...s, groups: set } };
      })
      .filter(
        ({ row, next, overrides }) =>
          !(strict && overrides) &&
          branch(id, nodes, next, settings)?.child === row.node,
      )
      .sort(
        (a, b) =>
          a.overrides - b.overrides || known(b.row.node) - known(a.row.node),
      );
    for (const { row, next } of options) {
      const done = search(row.node, next, strict, path);
      if (done) return done;
    }
    return null;
  }
  const start = sync ?? {};
  return (
    search(rootId, start, true, new Set()) ??
    search(rootId, start, false, new Set()) ??
    sync
  );
}

// A named setup event can set companion states (for example the mission beat).
// Only substitute a bundle when its primary assignment identifies one configuration.
export function setupBundles(events: { id: number; name: string }[],  nodes: Nodes) {
  const bundles = new Map();
  for (const event of events ?? []) {
    if (!/^MUS_(Set|Enter)/i.test(event.name)) continue;
    const effects = eventEffects(event.id, nodes);
    if (!effects.length || effects.some(e => e.delayMs || e.kind !== "group")) continue;
    const key = effects[0].id + "=" + effects[0].value;
    const groups = Object.fromEntries(effects.map(e => [e.id, e.value]));
    if (!bundles.has(key)) bundles.set(key, groups);
    else if (JSON.stringify(bundles.get(key)) !== JSON.stringify(groups)) bundles.set(key, null);
  }
  return bundles;
}

// These catalog selectors identify the active game mode, system and mission.
// The deepest applicable selection owns the local branches beneath it.
const scopeSelectors = new Set([
  "SC_Music_Master", "SC_Music_PU_SystemOrShared", "SC_Music_PU_StarSystem",
  "MUS_SC_Ingame_Mission", "SC_Music_PU_Missions", "MUS_PU_Nyx_Missions",
]);

// Translate a destination's switch requirements into the controls that drive them.
function sliderInputs(changes: [number, number][], path: ReturnType<typeof resolve>["steps"], sync: GameSync, settings?: Partial<GameSyncSettings>) {
  const groups: Record<string, number | null> = Object.fromEntries(changes), parameters: Record<number, number> = {};
  const drivers = settings?.switchGroups ?? {};
  const required = Object.fromEntries([...path.flatMap((step) => step.values).filter(([, v]) => v !== 0), ...changes]);
  // Only the changed groups' sliders move; each value still has to keep every
  // group on the path that slider drives.
  const ids = new Set(changes.flatMap(([g]) => { const driver = drivers[g]; return driver?.points?.length ? [driver.parameter] : []; }));
  if (!ids.size) return {};
  for (const id of ids) {
    const driven = Object.entries(drivers).filter(([, d]) => d.parameter === id && d.points?.length);
    const current = parameterValue(id, sync, settings);
    const candidates = [current, ...driven.flatMap(([, d]) => d.points.map(([x]) => x))
      .sort((a, b) => Math.abs(a - current) - Math.abs(b - current))];
    const value = candidates.find(x => driven.every(([g]) => !Object.hasOwn(required, g) ||
      groupValue(g as `${number}`, { parameters: { [id]: x } }, settings) === required[g]));
    if (value === undefined) return null;
    parameters[id] = value;
    for (const [g] of driven) {
      delete groups[g];
      if (sync?.groups?.[g] != null) groups[g] = null;
    }
  }
  return { inputs: { groups, parameters } };
}

export interface Choice {
  id: string; group: number; value: number; groupName: string; label: string; target: number;
  depth: number; overlap: number; changes: [number, number][]; elsewhere?: boolean;
  inputs?: { groups: Record<string, number | null>; parameters: Record<number, number> };
};
export function* choiceSteps(rootId: number, nodes: Nodes, sync: GameSync, settings?: Partial<GameSyncSettings>, { audible, bundles, local = false, classify = false }: { audible?: (id: number) => boolean; bundles?: Map<string, Record<number, number> | null>; local?: boolean; classify?: boolean } = {}) {
  const current = resolve(rootId, nodes, sync, settings),
    found: (Choice & {level: number})[] = [],
    seen = new Set();
  const scopeDepth = local || classify ? current.steps.findLastIndex(step => step.values.some(
    ([group, value]) => value !== 0 && scopeSelectors.has(settings?.names?.[group as number] ?? ""),
  )) : -1;
  const activeGroups = new Set(current.steps.flatMap(step => step.values.map(([g]) => g)));
  for (const [depth,step] of current.steps.entries()) {
    const node = nodes[step.container];
    for (const [level,group] of groupsOf(node).entries()) {
      const now = groupValue(group, sync, settings, NONE);
      for (const value of keysAt(node, level)) {
        yield;
        const id = group + "=" + value;
        if (value === now || seen.has(id)) continue;
        const bundle = bundles?.get(id);
        let next: GameSync = bundle
            ? { ...sync, groups: { ...sync?.groups, ...bundle } }
            : withGroup(sync, group, value),
          dest = resolve(rootId, nodes, next, settings);
        // A branch whose deeper switches the game has not set yet still
        // counts, together with the extra values it needs.
        if (dest.target == null || (audible && !audible(dest.target))) {
          next = completeSync(rootId, nodes, next, settings, { audible });
          dest = resolve(rootId, nodes, next, settings);
          if (next.groups?.[group] !== value) continue;
        }
        const target = dest.target;
        if (target == null || target === current.target) continue;
        if (audible && !audible(target)) continue;
        const elsewhere = scopeDepth >= 0 && current.steps.slice(0, scopeDepth + 1).some(
          (step, i) => dest.steps[i]?.child !== step.child,
        );
        if (local && elsewhere) continue;
        if (bundle && Object.entries(bundle).some(([g, v]) => next.groups![g] !== v)) continue;
        const overlap = new Set(dest.steps.flatMap(step =>
          step.values.map(([g]) => g).filter(g => activeGroups.has(g)))).size;
        const pathGroups = new Map(dest.steps.flatMap(step => step.values.map(([id]) => [String(id), id] as const)));
        const changes: [number, number][] = Object.keys(next.groups ?? {})
          .filter((g) => g !== String(group) && (Object.hasOwn(bundle ?? {}, g) || next.groups![g] !== sync?.groups?.[g]))
          .map((g) => [pathGroups.get(g) ?? Number(g), next.groups![g]]);
        changes.unshift([group, value]);
        const mapped = sliderInputs(changes, dest.steps, sync, settings);
        if (!mapped) continue;
        if (mapped.inputs) {
          const actual = applySync(copySync(sync), mapped.inputs);
          if (resolve(rootId, nodes, actual, settings).target !== target) continue;
        }
        seen.add(id);
        found.push({
          ...mapped,
          ...(classify && { elsewhere }),
          id,
          group,
          value,
          groupName: groupName(group, settings),
          label: valueName(value, group, settings),
          overlap,
          target,
          depth,
          changes,
          level,
        });
      }
    }
  }
  return found
    .sort(
      (a, b) =>
        b.depth - a.depth ||
        b.level - a.level ||
        a.label.localeCompare(b.label),
    )
    .map(({ level, ...choice }) => choice);
}

export function choices(...args: Parameters<typeof choiceSteps>) {
  const search = choiceSteps(...args);
  let result = search.next();
  while (!result.done) result = search.next();
  return result.value;
}

export function switchPath(nodeId: number | undefined, nodes: Nodes) {
  return ancestors(nodeId, nodes).reverse();
}

// The fewest group changes that make `parent` pick `child`, or null.
function leadTo(parent: number, child: number, nodes: Nodes, sync: GameSync, settings: Partial<GameSyncSettings> | undefined, holds: (next: GameSync) => boolean) {
  const node = nodes[parent],
    groups = groupsOf(node);
  let best = null;
  for (const row of treeRows(node).filter((r) => r.node === child)) {
    const values = row.values.slice(-groups.length);
    for (const neutral of [false, true]) {
      const set = { ...sync.groups };
      values.forEach((key: number, level: number) => {
        const group = groups[level];
        if (key !== 0) set[group] = key;
        else if (neutral) {
          // A fallback row is diverted when the current value is one this
          // level tests; move the group to a value it does not test.
          const keys = keysAt(node, level);
          if (!keys.has(groupValue(group, { ...sync, groups: set }, settings)))
            return;
          delete set[group];
          if (keys.has(groupValue(group, { ...sync, groups: set }, settings)))
            set[group] = keys.has(NONE) ? 0 : NONE;
        }
      });
      const next = { ...sync, groups: set };
      if (branch(parent, nodes, next, settings)?.child !== child) continue;
      const changed = Object.keys({ ...sync.groups, ...set }).filter(
          (g) => sync.groups?.[g] !== set[g],
        ),
        cost = changed.length + (holds(next) ? 0 : 1000);
      if (!best || cost < best.cost) best = { cost, next, changed };
      break;
    }
  }
  return best;
}

export function impliedSync(nodeId: number, nodes: Nodes, sync: GameSync, settings?: Partial<GameSyncSettings>) {
  const chain = switchPath(nodeId, nodes);
  let out = { ...sync, groups: { ...sync?.groups } };
  const leads = (i: number, s: GameSync) =>
    nodes[chain[i]]?.type !== SWITCH ||
    branch(chain[i], nodes, s, settings)?.child === chain[i + 1];
  // A deeper container can test a group an upper one already relies on, so
  // the walk repeats until the whole chain holds or stops improving.
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (let i = 0; i < chain.length - 1; i++) {
      const parent = chain[i],
        child = chain[i + 1];
      if (leads(i, out)) continue;
      // Prefer values that keep every container above on the path too.
      const holds = (s: GameSync) => chain.slice(0, i).every((_, k) => leads(k, s)),
        best = leadTo(parent, child, nodes, out, settings, holds);
      if (best) {
        out = best.next;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return out;
}

export function logicOnly(containerId: number, nodes: Nodes, segmentsById: Map<number, Segment>, media: Record<number, Media>) {
  const seen = new Set();
  let segments = 0;
  function silent(id: number): boolean {
    if (seen.has(id)) return true;
    seen.add(id);
    const segment = segmentsById.get(id);
    if (segment) {
      segments++;
      return silentTracks(segment.tracks, media);
    }
    const node = nodes[id];
    return MUSIC.has(node?.type) && (node.children ?? []).every(silent);
  }
  return silent(containerId) && segments > 0;
}

const now = (effects: ReturnType<typeof eventEffects>) => effects.filter((e) => e.delayMs === 0);
const firstSegment = (target: number, nodes: Nodes) =>
  nodes[target]?.type === PLAYLIST
    ? createPlaylist(target, nodes, () => 0).next()
    : target;

export function initialSync(
  startEventId: number,
  nodes: Nodes,
  segmentsById: Map<number, Segment>,
  media: Record<number, Media>,
  settings?: Partial<GameSyncSettings>,
) {
  const effects = eventEffects(startEventId, nodes);
  let sync = applyEffects(
    { groups: {}, parameters: {} },
    now(effects),
    settings,
  );
  const controllers = now(effects)
    .filter((e) => e.kind === "play")
    .map((e) => e.id)
    .filter((id) => logicOnly(id, nodes, segmentsById, media));
  // A controller's opening cue can move it to another branch whose own
  // opening cue then fires, so this settles over a few rounds without
  // re-running the same controller cue twice.
  const fired = new Set();
  for (let round = 0; round < 8; round++) {
    const before = JSON.stringify(sync);
    for (const id of controllers) {
      const target = resolve(id, nodes, sync, settings).target,
        segment = target != null ? segmentsById.get(firstSegment(target, nodes)!) : undefined;
      if (!segment) continue;
      for (const cue of eventCues(segment)) {
        if (cue.atMs !== 0) continue;
        const key = id + "|" + segment.id + "|" + cue.eventId;
        if (fired.has(key)) continue;
        fired.add(key);
        sync = applyEffects(
          sync,
          now(eventEffects(cue.eventId, nodes)),
          settings,
        );
      }
    }
    if (JSON.stringify(sync) === before) break;
  }
  return sync;
}

export function startEvents(events: { id: number; name: string }[],  nodes: Nodes) {
  return list(events)
    .filter((e) =>
      eventEffects(e.id, nodes).some(
        (x) => x.kind === "play" && nodes[x.id]?.type === SWITCH,
      ),
    )
    .map((e) => ({ id: e.id, name: e.name }))
    .sort(
      (a, b) =>
        Number(b.name === "Play_Global_Music") - Number(a.name === "Play_Global_Music") ||
        a.name.localeCompare(b.name),
    );
}
