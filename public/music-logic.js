// What Wwise's interactive music would play for a given game situation: event
// side effects, switch-container resolution, playlist order and the choices a
// listener can make. Pure functions over catalog data; no audio, no DOM.
import { NONE, ancestors, groupValue, parameterValue } from "./wwise.js";
import { valueLabel } from "./library.js";

const list = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const SWITCH = "CAkMusicSwitchCntr",
  PLAYLIST = "CAkMusicRanSeqCntr",
  SEGMENT = "CAkMusicSegment",
  ENTRY = "43573010",
  EXIT = "1539036744";
const MUSIC = new Set([SWITCH, PLAYLIST, SEGMENT]);

function prop(node, label) {
  const found = list(node?.pProps)
    .flatMap((b) => list(b.AkPropBundle))
    .find((p) => p.pID?.label === label);
  return found ? Number(found.pValue) : undefined;
}

export function groupName(id, settings) {
  const name = settings?.names?.[id];
  return name ? valueLabel(name, "") : "Group " + id;
}
export function valueName(value, group, settings) {
  const name = settings?.names?.[value];
  if (name) return valueLabel(name, settings.names[group] ?? "");
  return value === NONE ? "None" : "Value " + value;
}

export function eventEffects(eventId, nodes) {
  const out = [];
  function visit(id, delay, stack) {
    const event = nodes[id];
    // A cycle only ends the branch that loops; the same event reached by two
    // routes still runs twice, as it would in game.
    if (event?.type !== "CAkEvent" || stack.has(id)) return;
    stack = new Set(stack).add(id);
    for (const actionId of event.actions ?? []) {
      const a = nodes[actionId],
        x = a?.action ?? {};
      if (!a) continue;
      const delayMs = delay + (prop(a, "DelayTime") || 0),
        fade = prop(a, "TransitionTime"),
        add = (kind, id, value) =>
          out.push({
            delayMs,
            kind,
            id,
            ...(value !== undefined && { value }),
            ...(fade !== undefined && { transitionMs: fade }),
          });
      if (a.type === "CAkActionSetState")
        add("group", x.ulStateGroupID, x.ulTargetStateID);
      else if (a.type === "CAkActionSetSwitch")
        add("group", x.ulSwitchGroupID, x.ulSwitchStateID);
      else if (a.type === "CAkActionSetGameParameter") {
        const meaning = x.eValueMeaning?.label;
        add(
          "parameter",
          x.idExt,
          x.base !== undefined && meaning !== "Default"
            ? Number(x.base)
            : undefined,
        );
        if (meaning === "Offset") out.at(-1).offset = true;
        if (meaning === "Default") out.at(-1).reset = true;
      } else if (a.type === "CAkActionPlay") add("play", x.idExt);
      else if (a.type === "CAkActionStop") add("stop", x.idExt);
      else if (a.type === "CAkActionTrigger") add("trigger", x.idExt);
      else if (a.type === "CAkActionSeek") add("seek", x.idExt);
      else if (a.type === "CAkActionPlayEvent") visit(x.idExt, delayMs, stack);
    }
  }
  visit(eventId, 0, new Set());
  return out.sort((a, b) => a.delayMs - b.delayMs);
}

// `settings` is optional and only supplies defaults for offset changes.
export function applyEffects(sync, effects, settings) {
  const groups = { ...sync?.groups },
    parameters = { ...sync?.parameters };
  for (const e of effects)
    if (e.kind === "group") groups[e.id] = e.value;
    else if (e.kind === "parameter") {
      if (e.reset) delete parameters[e.id];
      else if (e.value !== undefined)
        parameters[e.id] = e.offset
          ? parameterValue(e.id, { parameters }, settings) + e.value
          : e.value;
    }
  return { ...sync, groups, parameters };
}

const groupsOf = (node) =>
  list(node?.pArguments?.AkGameSync).map((a) => a.ulGroup);
// Best-match search: the exact value first, then the "0" (any) branch, which
// is also where a dead-end exact branch backs off to.
function branch(id, nodes, sync, settings) {
  const node = nodes[id],
    groups = groupsOf(node);
  function walk(x, depth, values) {
    if (x.audioNodeId !== undefined) return { child: x.audioNodeId, values };
    if (!x.pNodes || depth >= groups.length) return null;
    const group = groups[depth],
      value = groupValue(group, sync, settings, NONE),
      options = list(x.pNodes.Node);
    const exact = options.find((o) => o.key === value),
      any = options.find((o) => o.key === "0");
    for (const o of exact === any ? [any] : [exact, any])
      if (o) {
        const found = walk(o, depth + 1, [...values, [group, o.key]]);
        if (found) return found;
      }
    return null;
  }
  const root = list(node?.AkDecisionTree?.pNodes?.Node)[0];
  return root ? walk(root, 0, []) : null;
}

export function resolve(containerId, nodes, sync, settings) {
  const path = [containerId],
    steps = [];
  let id = containerId;
  while (nodes[id]?.type === SWITCH) {
    const found = branch(id, nodes, sync, settings);
    steps.push({
      container: id,
      child: found?.child ?? null,
      values: found?.values ?? [],
    });
    if (!found || found.child === "0" || path.includes(found.child))
      return { target: null, path, steps };
    path.push((id = found.child));
  }
  const type = nodes[id]?.type;
  return {
    target: type === PLAYLIST || type === SEGMENT ? id : null,
    path,
    steps,
  };
}

const rootItem = (node) =>
  list([].concat(node?.pPlayList ?? [])[0]?.AkMusicRanSeqPlaylistItem)[0];
const itemsOf = (item) =>
  list([].concat(item.pPlayList ?? [])[0]?.AkMusicRanSeqPlaylistItem);

function containsSegment(item, id) {
  return !!item && (item.SegmentID === id ||
    (item.SegmentID === "0" && itemsOf(item).some((child) => containsSegment(child, id))));
}

export function playlistContains(node, id) {
  return containsSegment(rootItem(node), id);
}

export function playlistPieces(target, nodes) {
  if (nodes[target]?.type === SEGMENT) return [target];
  const ids = new Set();
  function visit(item) {
    if (!item) return;
    if (item.SegmentID !== "0") ids.add(item.SegmentID);
    else itemsOf(item).forEach(visit);
  }
  visit(rootItem(nodes[target]));
  return [...ids];
}

export function createPlaylist(playlistId, nodes, random = Math.random, firstSegment) {
  const root = rootItem(nodes[playlistId]),
    states = new Map(),
    known = new Map();
  const playable = (item) => {
    if (!known.has(item))
      known.set(
        item,
        item.SegmentID !== "0" || itemsOf(item).some((c) => playable(c)),
      );
    return known.get(item);
  };
  const state = (item) => {
    if (!states.has(item))
      states.set(item, { index: 0, history: [], pool: [] });
    return states.get(item);
  };
  // LoopMin/LoopMax are offsets the loop count is randomised by.
  function loops(item) {
    let count = Number(item.Loop);
    if (!count) return Infinity;
    const low = Number(item.LoopMin) || 0,
      high = Number(item.LoopMax) || 0;
    if (low || high) count += low + Math.floor(random() * (high - low + 1));
    return Math.max(1, count);
  }
  function choose(item, kids, forced = -1) {
    const s = state(item),
      shuffle = +item.bIsShuffle,
      all = kids.flatMap((k, i) => (playable(k) ? [i] : []));
    if (shuffle && !s.pool.length) s.pool = all;
    const options = shuffle ? s.pool : all,
      avoid = Math.min(Number(item.wAvoidRepeatCount) || 0, all.length - 1),
      recent = avoid > 0 ? s.history.slice(-avoid) : [];
    let allowed = options.filter((i) => !recent.includes(i));
    if (!allowed.length) allowed = options;
    let weights = allowed.map((i) =>
      +item.bIsUsingWeight ? Math.max(0, Number(kids[i].Weight) || 0) : 1,
    );
    let total = weights.reduce((a, b) => a + b, 0);
    if (!(total > 0)) {
      weights = allowed.map(() => 1);
      total = allowed.length;
    }
    let x = random() * total,
      pick = allowed.at(-1);
    for (let k = 0; k < allowed.length; k++)
      if ((x -= weights[k]) < 0) {
        pick = allowed[k];
        break;
      }
    if (forced >= 0) pick = forced;
    const keep = Math.max(avoid, 8);
    s.history = [...s.history.slice(-keep), pick];
    if (shuffle) s.pool = s.pool.filter((i) => i !== pick);
    return pick;
  }
  function* play(item) {
    if (!item || !playable(item)) return;
    const times = loops(item);
    if (item.SegmentID !== "0") {
      firstSegment = null;
      for (let k = 0; k < times; k++) yield item.SegmentID;
      return;
    }
    const kids = itemsOf(item),
      type = item.eRSType?.label;
    for (let k = 0; k < times; k++) {
      const first = firstSegment == null ? -1 :
        kids.findIndex((child) => containsSegment(child, firstSegment));
      if (type === "StepSequence") {
        const s = state(item);
        let i = first >= 0 ? first : s.index;
        while (!playable(kids[i % kids.length])) i++;
        s.index = (i + 1) % kids.length;
        yield* play(kids[i % kids.length]);
      } else if (type === "StepRandom") yield* play(kids[choose(item, kids, first)]);
      else if (type === "ContinuousRandom") {
        const count = kids.filter((c) => playable(c)).length;
        for (let j = 0; j < count; j++) yield* play(kids[choose(item, kids, j === 0 ? first : -1)]);
      } else for (let j = Math.max(first, 0); j < kids.length; j++) yield* play(kids[j]);
    }
  }
  const cursor = play(root);
  return { next: () => cursor.next().value ?? null };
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

export function choices(rootId, nodes, sync, settings, { audible, bundles, local = false } = {}) {
  const current = resolve(rootId, nodes, sync, settings),
    found = [],
    seen = new Set();
  const scopeDepth = local ? current.steps.findLastIndex(step => step.values.some(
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
        if (scopeDepth >= 0 && current.steps.slice(0, scopeDepth + 1).some(
          (step, i) => dest.steps[i]?.child !== step.child,
        )) continue;
        if (bundle && Object.entries(bundle).some(([g, v]) => next.groups[g] !== v)) continue;
        const overlap = new Set(dest.steps.flatMap(step =>
          step.values.map(([g]) => g).filter(g => activeGroups.has(g)))).size;
        seen.add(id);
        const changes = Object.keys(next.groups)
          .filter((g) => g !== group && (Object.hasOwn(bundle ?? {}, g) || next.groups[g] !== sync?.groups?.[g]))
          .map((g) => [g, next.groups[g]]);
        found.push({
          id,
          group,
          value,
          groupName: groupName(group, settings),
          label: valueName(value, group, settings),
          overlap,
          target,
          depth,
          changes: [[group, value], ...changes],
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
      return segment.tracks.every((t) =>
        t.clips.every((c) => c.sourceID === "0" || !media[c.sourceID] || media[c.sourceID].silent),
      );
    }
    const node = nodes[id];
    return MUSIC.has(node?.type) && (node.children ?? []).every(silent);
  }
  return silent(containerId) && segments > 0;
}

export function eventCues(segment) {
  return (segment?.tracks ?? [])
    .flatMap((t) => t.clips)
    .filter((c) => c.sourceID === "0" && c.eventID && c.eventID !== "0")
    .map((c) => ({
      atMs: Math.max(0, Number(c.fPlayAt) + (Number(c.fBeginTrimOffset) || 0)),
      eventId: c.eventID,
    }))
    .sort((a, b) => a.atMs - b.atMs);
}

export function cues(segment) {
  const rows = list(segment?.markers?.AkMusicMarkerWwise),
    at = (row) => Number(row.fPosition);
  const entry = rows.find((r) => r.id === ENTRY),
    exit = rows.find((r) => r.id === EXIT);
  return {
    entry: entry ? at(entry) : 0,
    exit: exit ? at(exit) : Number(segment?.durationMs) || 0,
    custom: rows
      .filter((r) => r.id !== ENTRY && r.id !== EXIT)
      .map((r) => ({ id: r.id, name: r.pMarkerName ?? "", atMs: at(r) }))
      .sort((a, b) => a.atMs - b.atMs),
  };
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
