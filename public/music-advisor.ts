// Listener-side reading of the music model, and Star Citizen specifics: names
// for groups and values, the conditions and choices the Music Logic view
// offers, sync values that reach a chosen piece, CIG's silent logic
// controllers, setup events, scope selectors and the global start event.
// None of this is something Wwise itself does; that lives in music-logic.js.
import { NONE, ancestors, groupValue, list, parameterValue, syncDb } from "./wwise.js";
import { valueLabel } from "./value-names.js";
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
} from "./music-logic.js";

// How much of a piece the game's values silence: everything (a volume on its
// lineage is at the floor), or some of the layers that have audio.
const SILENT = -90;
export function silenceAt(segment, nodes, sync, settings) {
  const playing = (segment?.tracks ?? []).filter((t) => t.clips.length),
    lineage = ancestors(segment.id, nodes).reduce((sum, id) => sum + syncDb(id, nodes, sync, settings), 0);
  return {
    silenced: lineage <= SILENT,
    silent: playing.filter((t) => syncDb(t.id, nodes, sync, settings) <= SILENT).length,
    total: playing.length,
  };
}
export const silenceNote = (s, what = "cue") =>
  s.silenced
    ? "The game silences this " + what + " at these values."
    : s.silent
      ? s.silent + " of " + s.total + " layers silent at these values"
      : "";

export function groupName(id, settings) {
  const name = settings?.names?.[id];
  return name ? valueLabel(name, "") : "Group " + id;
}
export function valueName(value, group, settings) {
  const name = settings?.names?.[value];
  if (name) return valueLabel(name, settings.names[group] ?? "");
  return value === NONE ? "None" : "Value " + value;
}

const levelKeys = new WeakMap();
// The values a container's tree tests at one level, "0" left out.
function keysAt(node, depth) {
  if (!levelKeys.has(node)) {
    const levels = [];
    const walk = (x, d) => {
      for (const o of list(x.pNodes?.Node)) {
        if (o.key !== "0") (levels[d] ??= new Set()).add(o.key);
        walk(o, d + 1);
      }
    };
    const root = list(node.AkDecisionTree?.pNodes?.Node)[0];
    if (root) walk(root, 0);
    levelKeys.set(node, levels);
  }
  return levelKeys.get(node)[depth] ?? new Set();
}
function treeRows(node) {
  const rows = [];
  const walk = (x, values) => {
    for (const o of list(x.pNodes?.Node)) {
      if (o.audioNodeId !== undefined)
        rows.push({ node: o.audioNodeId, values: [...values, o.key] });
      walk(o, [...values, o.key]);
    }
  };
  const root = list(node?.AkDecisionTree?.pNodes?.Node)[0];
  if (root) walk(root, []);
  return rows;
}

export function conditions(rootIds, nodes, sync, settings) {
  const out = [],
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
          valueName: value ? valueName(value, id, settings) : "",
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

const withGroup = (sync, group, value) => ({
  ...sync,
  groups: { ...sync?.groups, [group]: value },
});

// Fills in groups the game has not set until resolving from `rootId` reaches
// something to play: the current branch where it leads somewhere, else the
// first tree row that does. Values `sync` already holds are only overridden
// when no other way works. Returns `sync` unchanged when nothing works.
export function completeSync(rootId, nodes, sync, settings, { audible } = {}) {
  const tested = new Map(),
    // The group values the switches under `id` test: a branch that asks for
    // values the game has already set is likelier the one it means.
    under = (id, seen = new Set()) => {
      if (tested.has(id)) return tested.get(id);
      const found = new Set();
      if (nodes[id]?.type === SWITCH && !seen.has(id)) {
        seen.add(id);
        const groups = groupsOf(nodes[id]);
        for (const row of treeRows(nodes[id])) {
          row.values.forEach((key, level) =>
            found.add(groups[level] + "=" + key),
          );
          for (const pair of under(row.node, seen)) found.add(pair);
        }
      }
      tested.set(id, found);
      return found;
    },
    known = (id) =>
      Object.entries(sync?.groups ?? {}).filter(([g, v]) =>
        under(id).has(g + "=" + v),
      ).length,
    playable = (s) => {
      const target = resolve(rootId, nodes, s, settings).target;
      return target && (!audible || audible(target));
    };
  function search(id, s, strict, tried) {
    const node = nodes[id];
    if (node?.type !== SWITCH) return playable(s) ? s : null;
    const current = branch(id, nodes, s, settings);
    if (current && current.child !== "0") {
      const done = search(current.child, s, strict, tried);
      if (done) return done;
    }
    if (tried.has(id)) return null;
    tried.add(id);
    const groups = groupsOf(node);
    const options = treeRows(node)
      .filter((row) => row.node !== "0" && row.node !== current?.child)
      .map((row) => {
        const set = { ...s.groups };
        let overrides = 0;
        row.values.forEach((key, level) => {
          if (key === "0" || set[groups[level]] === key) return;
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
      const done = search(row.node, next, strict, tried);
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
export function setupBundles(events, nodes) {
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
function sliderInputs(changes, path, sync, settings) {
  const groups = Object.fromEntries(changes), parameters = {};
  const drivers = settings?.switchGroups ?? {};
  const required = new Map([...path.flatMap(step => step.values).filter(([, v]) => v !== "0"), ...changes]);
  // Only the changed groups' sliders move; each value still has to keep every
  // group on the path that slider drives.
  const ids = new Set(changes.filter(([g]) => drivers[g]?.points?.length).map(([g]) => drivers[g].parameter));
  if (!ids.size) return {};
  for (const id of ids) {
    const driven = Object.entries(drivers).filter(([, d]) => d.parameter === id && d.points?.length);
    const current = parameterValue(id, sync, settings);
    const candidates = [current, ...driven.flatMap(([, d]) => d.points.map(([x]) => x))
      .sort((a, b) => Math.abs(a - current) - Math.abs(b - current))];
    const value = candidates.find(x => driven.every(([g]) => !required.has(g) ||
      groupValue(g, { parameters: { [id]: x } }, settings) === required.get(g)));
    if (value === undefined) return null;
    parameters[id] = value;
    for (const [g] of driven) {
      delete groups[g];
      if (sync?.groups?.[g] != null) groups[g] = null;
    }
  }
  return { inputs: { groups, parameters } };
}

export function choices(rootId, nodes, sync, settings, { audible, bundles, local = false, classify = false } = {}) {
  const current = resolve(rootId, nodes, sync, settings),
    found = [],
    seen = new Set();
  const scopeDepth = local || classify ? current.steps.findLastIndex(step => step.values.some(
    ([group, value]) => value !== "0" && scopeSelectors.has(settings?.names?.[group]),
  )) : -1;
  const activeGroups = new Set(current.steps.flatMap(step => step.values.map(([g]) => g)));
  current.steps.forEach((step, depth) => {
    const node = nodes[step.container];
    groupsOf(node).forEach((group, level) => {
      const now = groupValue(group, sync, settings, NONE);
      for (const value of keysAt(node, level)) {
        const id = group + "=" + value;
        if (value === now || seen.has(id)) continue;
        const bundle = bundles?.get(id);
        let next = bundle
            ? { ...sync, groups: { ...sync?.groups, ...bundle } }
            : withGroup(sync, group, value),
          dest = resolve(rootId, nodes, next, settings);
        // A branch whose deeper switches the game has not set yet still
        // counts, together with the extra values it needs.
        if (!dest.target || (audible && !audible(dest.target))) {
          next = completeSync(rootId, nodes, next, settings, { audible });
          dest = resolve(rootId, nodes, next, settings);
          if (next.groups[group] !== value) continue;
        }
        const target = dest.target;
        if (!target || target === current.target) continue;
        if (audible && !audible(target)) continue;
        const elsewhere = scopeDepth >= 0 && current.steps.slice(0, scopeDepth + 1).some(
          (step, i) => dest.steps[i]?.child !== step.child,
        );
        if (local && elsewhere) continue;
        if (bundle && Object.entries(bundle).some(([g, v]) => next.groups[g] !== v)) continue;
        const overlap = new Set(dest.steps.flatMap(step =>
          step.values.map(([g]) => g).filter(g => activeGroups.has(g)))).size;
        const changes = Object.keys(next.groups)
          .filter((g) => g !== group && (Object.hasOwn(bundle ?? {}, g) || next.groups[g] !== sync?.groups?.[g]))
          .map((g) => [g, next.groups[g]]);
        changes.unshift([group, value]);
        const mapped = sliderInputs(changes, dest.steps, sync, settings);
        if (!mapped) continue;
        if (mapped.inputs) {
          const actual = { groups: { ...sync?.groups, ...mapped.inputs.groups }, parameters: { ...sync?.parameters, ...mapped.inputs.parameters } };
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
    });
  });
  return found
    .sort(
      (a, b) =>
        b.depth - a.depth ||
        b.level - a.level ||
        a.label.localeCompare(b.label),
    )
    .map(({ level, ...choice }) => choice);
}

export function switchPath(nodeId, nodes) {
  return ancestors(nodeId, nodes).reverse();
}

// The fewest group changes that make `parent` pick `child`, or null.
function leadTo(parent, child, nodes, sync, settings, holds) {
  const node = nodes[parent],
    groups = groupsOf(node);
  let best = null;
  for (const row of treeRows(node).filter((r) => r.node === child)) {
    const values = row.values.slice(-groups.length);
    for (const neutral of [false, true]) {
      const set = { ...sync.groups };
      values.forEach((key, level) => {
        const group = groups[level];
        if (key !== "0") set[group] = key;
        else if (neutral) {
          // A fallback row is diverted when the current value is one this
          // level tests; move the group to a value it does not test.
          const keys = keysAt(node, level);
          if (!keys.has(groupValue(group, { ...sync, groups: set }, settings)))
            return;
          delete set[group];
          if (keys.has(groupValue(group, { ...sync, groups: set }, settings)))
            set[group] = keys.has(NONE) ? "0" : NONE;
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

export function impliedSync(nodeId, nodes, sync, settings) {
  const chain = switchPath(nodeId, nodes);
  let out = { ...sync, groups: { ...sync?.groups } };
  const leads = (i, s) =>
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
      const holds = (s) => chain.slice(0, i).every((_, k) => leads(k, s)),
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

export function logicOnly(containerId, nodes, segmentsById, media) {
  const seen = new Set();
  let segments = 0;
  function silent(id) {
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

const now = (effects) => effects.filter((e) => e.delayMs === 0);
const firstSegment = (target, nodes) =>
  nodes[target]?.type === PLAYLIST
    ? createPlaylist(target, nodes, () => 0).next()
    : target;

export function initialSync(
  startEventId,
  nodes,
  segmentsById,
  media,
  settings,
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
        segment = target && segmentsById.get(firstSegment(target, nodes));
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

export function startEvents(events, nodes) {
  return list(events)
    .filter((e) =>
      eventEffects(e.id, nodes).some(
        (x) => x.kind === "play" && nodes[x.id]?.type === SWITCH,
      ),
    )
    .map((e) => ({ id: e.id, name: e.name }))
    .sort(
      (a, b) =>
        (b.name === "Play_Global_Music") - (a.name === "Play_Global_Music") ||
        a.name.localeCompare(b.name),
    );
}
