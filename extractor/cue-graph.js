import path from "node:path";
import { isMusicSuite as suite } from "./music-suite.js";
const list = (value) => (value == null ? [] : [].concat(value));
function treeTargets(tree, visit) {
  for (const node of list(tree?.Node)) {
    if (node.audioNodeId) visit(node.audioNodeId);
    if (node.pNodes) treeTargets(node.pNodes, visit);
  }
}

function collectBranches(branches, id, n) {
  if (!n.AkDecisionTree) return;
  const groups = list(n.pArguments?.AkGameSync).map((x) => x.ulGroup);
  function visit(tree, chain) {
    for (const x of list(tree.Node)) {
      const next = chain === null ? [] : [...chain, x.key];
      if (x.audioNodeId) {
        const conditions = groups
          .slice(0, next.length)
          .map((g, i) => [g, next[i]]);
        for (const [g, v] of conditions)
          if (v !== "0") {
            const key = g + "/" + v;
            if (!branches.has(key)) branches.set(key, []);
            branches.get(key).push({
              container: id,
              node: x.audioNodeId,
              conditions,
            });
          }
      }
      if (x.pNodes) visit(x.pNodes, next);
    }
  }
  visit(n.AkDecisionTree.pNodes, null);
}

// Archive path order breaks ties between duplicate definitions across banks.
const byArchivePath = (results) =>
  [...results].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

// A container is written into every bank that uses it, each copy listing
// only the children that bank holds, so the copies' children are combined:
// the earlier copy's first.
function withChildren(kept, earlier, later) {
  if (!earlier?.children && !later.children) return kept;
  const merged = [...new Set([...(earlier?.children ?? []), ...(later.children ?? [])])];
  return {
    ...kept,
    children: merged,
    Children: {
      ulNumChilds: String(merged.length),
      ulChildID: merged.length === 1 ? merged[0] : merged,
    },
  };
}

// Stingers and transition rules the other copy has and the kept one lacks,
// rows compared by their JSON, are added after the kept copy's own.
function withRows(kept, other) {
  for (const [field, item] of [["pStingers", "CAkStinger"], ["pRules", "AkMusicTransitionRule"]]) {
    if (!other[field]) continue;
    const rows = list(kept[field]?.[item]);
    const keys = new Set(rows.map((row) => JSON.stringify(row)));
    const extra = list(other[field][item]).filter((row) => !keys.has(JSON.stringify(row)));
    if (extra.length) kept = { ...kept, [field]: { ...kept[field], [item]: [...rows, ...extra] } };
  }
  return kept;
}

// One node from an earlier copy (or none) and a later one. The music suite's
// copy wins; otherwise the earlier one does.
function mergeCopies(earlier, later, preferLater) {
  if (!earlier) return withChildren(later, earlier, later);
  const [kept, other] = preferLater ? [later, earlier] : [earlier, later];
  return withRows(withChildren(kept, earlier, later), other);
}

function indexNodes(results) {
  const nodes = new Map(),
    music = new Set(),
    branches = new Map();
  for (const { file, objects } of byArchivePath(results)) {
    const isMusicSuite = suite(path.posix.parse(file).name);
    for (const [id, n] of objects) {
      if (isMusicSuite) music.add(id);
      nodes.set(id, mergeCopies(nodes.get(id), n, isMusicSuite));
    }
  }
  for (const [id, n] of nodes) collectBranches(branches, id, n);
  return { nodes, music, branches };
}
export function assembleCues(bindings, results) {
  const { nodes, music, branches } = indexNodes(results);
  const keep = new Set(music),
    events = [];
  for (const [id, names] of bindings) {
    const actions = [],
      conditionalBranches = [],
      direct = new Set(),
      seen = new Set(),
      visited = new Set();
    function descend(j) {
      if (seen.has(j) || !nodes.has(j)) return;
      seen.add(j);
      keep.add(j);
      const n = nodes.get(j);
      for (const m of n.media ?? []) direct.add(m);
      for (const c of n.children ?? []) descend(c);
    }
    function event(j) {
      if (visited.has(j)) return;
      visited.add(j);
      keep.add(j);
      for (const ai of nodes.get(j)?.actions ?? []) {
        keep.add(ai);
        const a = nodes.get(ai),
          type = a?.type ?? "unresolved",
          x = a?.action ?? {};
        actions.push({ id: ai, type, ...x });
        if (type === "CAkActionPlayEvent") event(x.idExt);
        if (type === "CAkActionPlay") descend(x.idExt);
        conditionalBranches.push(
          ...(branches.get(
            (x.ulSwitchGroupID ?? x.ulStateGroupID) +
              "/" +
              (x.ulSwitchStateID ?? x.ulTargetStateID),
          ) ?? []),
        );
      }
    }
    event(id);
    events.push({
      id,
      name: names[0].name,
      bindings: names,
      actions,
      directMedia: [...direct].sort(),
      conditionalBranches,
    });
  }
  // Some banks reference bridge, stinger and switch-branch segments only
  // through their rules. Keep those objects and their tracks for playback.
  // Suite containers are kept without descending, and their children may sit
  // in other banks, so every kept node is expanded: what it names is kept
  // and expanded in turn, each node once.
  const work = [...keep];
  const expanded = new Set();
  const retain = (id) => {
    if (!nodes.has(id) || expanded.has(id)) return;
    expanded.add(id);
    keep.add(id);
    work.push(id);
  };
  while (work.length) {
    const node = nodes.get(work.pop());
    if (!node) continue;
    for (const child of node.children ?? []) retain(child);
    for (const row of list(node.pStingers?.CAkStinger)) retain(row.SegmentID);
    for (const row of list(node.pRules?.AkMusicTransitionRule)) retain(row.AkMusicTransitionObject?.segmentID);
    treeTargets(node.AkDecisionTree?.pNodes, retain);
  }
  const selected = [...nodes].filter(([id]) => keep.has(id)),
    objects = Object.fromEntries(selected),
    segments = [],
    stingers = new Map(),
    ids = new Set();
  for (const [id, n] of selected) {
    for (const m of n.media ?? []) if (m !== "0") ids.add(m);
    for (const s of list(n.pStingers?.CAkStinger)) {
      if (!stingers.has(s.TriggerID)) stingers.set(s.TriggerID, []);
      stingers.get(s.TriggerID).push({ container: id, ...s });
    }
    if (n.type === "CAkMusicSegment")
      segments.push({
        id,
        bank: n.bank,
        durationMs: Number(n.fDuration),
        markers: n.pArrayMarkers ?? {},
        tracks: (n.children ?? []).map((id) => {
          const tr = objects[id];
          return {
            id,
            trackType: tr?.eTrackType ?? null,
            clips: list(tr?.pPlaylist?.AkTrackSrcInfo),
          };
        }),
      });
  }
  for (const e of events)
    e.stingers = e.actions
      .filter((a) => a.type === "CAkActionTrigger")
      .flatMap((a) => stingers.get(a.idExt) ?? []);
  return { events, objects, segments, ids };
}
