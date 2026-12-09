// @ts-check
import path from "node:path";
import { isMusicSuite as suite } from "./music-suite.js";
/** @import { ActionFields, CatalogEvent, ConditionalBranch, DecisionTree, EventAction, EventBinding, EventStinger, Id, OneOrMany, Segment, WwiseObject } from "../types/catalog.js" */
/** A soundbank's objects by id, in its order (soundbanks.js parseSoundbank).
 * @typedef {{ file: string, objects: [Id, WwiseObject][] }} BankObjects */

/** @template T @param {OneOrMany<T> | null | undefined} value @returns {T[]} */
const list = (value) => (value == null ? [] : /** @type {T[]} */ ([]).concat(value));
/** @param {DecisionTree | undefined} tree @param {(id: Id) => void} visit */
function treeTargets(tree, visit) {
  for (const node of list(tree?.Node)) {
    if (node.audioNodeId) visit(node.audioNodeId);
    if (node.pNodes) treeTargets(node.pNodes, visit);
  }
}

/** @param {Map<string, ConditionalBranch[]>} branches @param {Id} id @param {WwiseObject} n */
function collectBranches(branches, id, n) {
  if (!n.AkDecisionTree) return;
  const groups = list(n.pArguments?.AkGameSync).map((x) => x.ulGroup);
  /** @param {DecisionTree} tree @param {Id[] | null} chain */
  function visit(tree, chain) {
    for (const x of list(tree.Node)) {
      const next = chain === null ? [] : [...chain, x.key];
      if (x.audioNodeId) {
        const conditions = groups
          .slice(0, next.length)
          .map((g, i) => /** @type {[Id, Id]} */ ([g, next[i]]));
        for (const [g, v] of conditions)
          if (v !== "0") {
            const key = g + "/" + v;
            if (!branches.has(key)) branches.set(key, []);
            branches.get(key)?.push({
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
/** @param {Iterable<BankObjects>} results */
const byArchivePath = (results) =>
  [...results].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

// A container is written into every bank that uses it, each copy listing
// only the children that bank holds, so the copies' children are combined:
// the earlier copy's first.
/** @param {WwiseObject} kept @param {WwiseObject | undefined} earlier @param {WwiseObject} later
 * @returns {WwiseObject} */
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
/** @param {WwiseObject} kept @param {WwiseObject} other */
function withRows(kept, other) {
  for (const [field, item] of /** @type {const} */ ([["pStingers", "CAkStinger"], ["pRules", "AkMusicTransitionRule"]])) {
    /** @type {Record<string, unknown> | undefined} */
    const theirs = other[field];
    if (!theirs) continue;
    /** @type {Record<string, unknown> | undefined} */
    const ours = kept[field];
    const rows = list(ours?.[item]);
    const keys = new Set(rows.map((row) => JSON.stringify(row)));
    const extra = list(theirs[item]).filter((row) => !keys.has(JSON.stringify(row)));
    if (extra.length) kept = { ...kept, [field]: { ...kept[field], [item]: [...rows, ...extra] } };
  }
  return kept;
}

// One node from an earlier copy (or none) and a later one. The music suite's
// copy wins; otherwise the earlier one does.
/** @param {WwiseObject | undefined} earlier @param {WwiseObject} later @param {boolean} preferLater */
function mergeCopies(earlier, later, preferLater) {
  if (!earlier) return withChildren(later, earlier, later);
  const [kept, other] = preferLater ? [later, earlier] : [earlier, later];
  return withRows(withChildren(kept, earlier, later), other);
}

/** @param {BankObjects[]} results */
function indexNodes(results) {
  /** @type {Map<Id, WwiseObject>} */
  const nodes = new Map(),
    /** @type {Set<Id>} */
    music = new Set(),
    /** @type {Map<string, ConditionalBranch[]>} */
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
/**
 * The catalog's events, objects and segments, from the triggers the game's
 * audio XML binds (`bindings`, by event id) and the music banks' objects.
 * `ids` are the recordings the kept objects play.
 * @param {Map<Id, EventBinding[]>} bindings @param {BankObjects[]} results
 */
export function assembleCues(bindings, results) {
  const { nodes, music, branches } = indexNodes(results);
  const keep = new Set(music),
    /** @type {CatalogEvent[]} */
    events = [];
  for (const [id, names] of bindings) {
    /** @type {EventAction[]} */
    const actions = [],
      /** @type {ConditionalBranch[]} */
      conditionalBranches = [],
      /** @type {Set<Id>} */
      direct = new Set(),
      /** @type {Set<Id>} */
      seen = new Set(),
      /** @type {Set<Id>} */
      visited = new Set();
    /** @param {Id} j */
    function descend(j) {
      if (seen.has(j) || !nodes.has(j)) return;
      seen.add(j);
      keep.add(j);
      const n = /** @type {WwiseObject} */ (nodes.get(j));
      for (const m of n.media ?? []) direct.add(m);
      for (const c of n.children ?? []) descend(c);
    }
    /** @param {Id} j */
    function event(j) {
      if (visited.has(j)) return;
      visited.add(j);
      keep.add(j);
      for (const ai of nodes.get(j)?.actions ?? []) {
        keep.add(ai);
        const a = nodes.get(ai),
          type = a?.type ?? "unresolved",
          x = a?.action ?? /** @type {Partial<ActionFields>} */ ({});
        actions.push({ id: ai, type, ...x });
        if (type === "CAkActionPlayEvent") event(/** @type {Id} */ (x.idExt));
        if (type === "CAkActionPlay") descend(/** @type {Id} */ (x.idExt));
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
  /** @param {Id | undefined} id */
  const retain = (id) => {
    if (id === undefined || !nodes.has(id) || expanded.has(id)) return;
    expanded.add(id);
    keep.add(id);
    work.push(id);
  };
  while (work.length) {
    const node = nodes.get(/** @type {Id} */ (work.pop()));
    if (!node) continue;
    for (const child of node.children ?? []) retain(child);
    for (const row of list(node.pStingers?.CAkStinger)) retain(row.SegmentID);
    for (const row of list(node.pRules?.AkMusicTransitionRule)) retain(row.AkMusicTransitionObject?.segmentID);
    treeTargets(node.AkDecisionTree?.pNodes, retain);
  }
  const selected = [...nodes].filter(([id]) => keep.has(id)),
    objects = Object.fromEntries(selected),
    /** @type {Segment[]} */
    segments = [],
    /** @type {Map<Id, EventStinger[]>} */
    stingers = new Map(),
    /** @type {Set<Id>} */
    ids = new Set();
  for (const [id, n] of selected) {
    for (const m of n.media ?? []) if (m !== "0") ids.add(m);
    for (const s of list(n.pStingers?.CAkStinger)) {
      if (!stingers.has(s.TriggerID)) stingers.set(s.TriggerID, []);
      stingers.get(s.TriggerID)?.push({ container: id, ...s });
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
    e.stingers = (e.actions ?? [])
      .filter((a) => a.type === "CAkActionTrigger")
      .flatMap((a) => stingers.get(/** @type {Id} */ (a.idExt)) ?? []);
  return { events, objects, segments, ids };
}
