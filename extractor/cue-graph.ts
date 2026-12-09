import path from "node:path";
import { isMusicSuite as suite } from "./music-suite.ts";
import type { ActionFields, CatalogEvent, ConditionalBranch, DecisionTree, EventAction, EventBinding, EventStinger, Id, OneOrMany, Segment, WwiseObject } from "../types/catalog.d.ts";
/** A soundbank's objects by id, in its order (soundbanks.ts parseSoundbank). */
export type BankObjects = { file: string, objects: [Id, WwiseObject][] };

const list = <T>(value: OneOrMany<T> | null | undefined): T[] => (value == null ? [] : ([] as T[]).concat(value));
function treeTargets(tree: DecisionTree | undefined, visit: (id: Id) => void) {
  for (const node of list(tree?.Node)) {
    if (node.audioNodeId !== undefined) visit(node.audioNodeId);
    if (node.pNodes) treeTargets(node.pNodes, visit);
  }
}

function collectBranches(branches: Map<string, ConditionalBranch[]>, id: Id, n: WwiseObject) {
  if (!n.AkDecisionTree) return;
  const groups = list(n.pArguments?.AkGameSync).map((x) => x.ulGroup);
  function visit(tree: DecisionTree, chain: Id[] | null) {
    for (const x of list(tree.Node)) {
      const next = chain === null ? [] : [...chain, x.key];
      if (x.audioNodeId !== undefined) {
        const conditions = groups
          .slice(0, next.length)
          .map((g, i) => ([g, next[i]] as [Id, Id]));
        for (const [g, v] of conditions)
          if (v !== 0) {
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
const byArchivePath = (results: Iterable<BankObjects>) =>
  [...results].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

// A container is written into every bank that uses it, each copy listing
// only the children that bank holds, so the copies' children are combined:
// the earlier copy's first.
function withChildren(kept: WwiseObject, earlier: WwiseObject | undefined, later: WwiseObject): WwiseObject {
  if (!earlier?.children && !later.children) return kept;
  const merged = [...new Set([...(earlier?.children ?? []), ...(later.children ?? [])])];
  return {
    ...kept,
    children: merged,
    Children: {
      ulNumChilds: merged.length,
      ulChildID: merged.length === 1 ? merged[0] : merged,
    },
  };
}

// Stingers and transition rules the other copy has and the kept one lacks,
// rows compared by their JSON, are added after the kept copy's own.
function withRows(kept: WwiseObject, other: WwiseObject) {
  for (const [field, item] of ([["pStingers", "CAkStinger"], ["pRules", "AkMusicTransitionRule"]] as const)) {
    const theirs: Record<string, unknown> | undefined = other[field];
    if (!theirs) continue;
    const ours: Record<string, unknown> | undefined = kept[field];
    const rows = list(ours?.[item]);
    const keys = new Set(rows.map((row) => JSON.stringify(row)));
    const extra = list(theirs[item]).filter((row) => !keys.has(JSON.stringify(row)));
    if (extra.length) kept = { ...kept, [field]: { ...kept[field], [item]: [...rows, ...extra] } };
  }
  return kept;
}

// One node from an earlier copy (or none) and a later one. The music suite's
// copy wins; otherwise the earlier one does.
function mergeCopies(earlier: WwiseObject | undefined, later: WwiseObject, preferLater: boolean) {
  if (!earlier) return withChildren(later, earlier, later);
  const [kept, other] = preferLater ? [later, earlier] : [earlier, later];
  return withRows(withChildren(kept, earlier, later), other);
}

function indexNodes(results: BankObjects[]) {
  const nodes = new Map<Id, WwiseObject>(),
    music = new Set<Id>(),
    branches = new Map<string, ConditionalBranch[]>();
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
/** The catalog's events, objects and segments, from the triggers the game's
 * audio XML binds (`bindings`, by event id) and the music banks' objects.
 * `ids` are the recordings the kept objects play. */
export function assembleCues(bindings: Map<Id, EventBinding[]>, results: BankObjects[]) {
  const { nodes, music, branches } = indexNodes(results);
  const keep = new Set(music),
    events: CatalogEvent[] = [];
  for (const [id, names] of bindings) {
    const actions: EventAction[] = [],
      conditionalBranches: ConditionalBranch[] = [],
      direct = new Set<Id>(),
      seen = new Set<Id>(),
      visited = new Set<Id>();
    function descend(j: Id) {
      if (seen.has(j) || !nodes.has(j)) return;
      seen.add(j);
      keep.add(j);
      const n = nodes.get(j)!;
      for (const m of n.media ?? []) direct.add(m);
      for (const c of n.children ?? []) descend(c);
    }
    function event(j: Id) {
      if (visited.has(j)) return;
      visited.add(j);
      keep.add(j);
      for (const ai of nodes.get(j)?.actions ?? []) {
        keep.add(ai);
        const a = nodes.get(ai),
          type = a?.type ?? "unresolved",
          x: Partial<ActionFields> = a?.action ?? {};
        actions.push({ id: ai, type, ...x });
        if (type === "CAkActionPlayEvent" && x.idExt !== undefined) event(x.idExt);
        if (type === "CAkActionPlay" && x.idExt !== undefined) descend(x.idExt);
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
      directMedia: [...direct].sort((a, b) => a - b),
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
  const retain = (id: Id | undefined) => {
    if (id === undefined || !nodes.has(id) || expanded.has(id)) return;
    expanded.add(id);
    keep.add(id);
    work.push(id);
  };
  while (work.length) {
    const node = nodes.get(work.pop()!);
    if (!node) continue;
    for (const child of node.children ?? []) retain(child);
    for (const row of list(node.pStingers?.CAkStinger)) retain(row.SegmentID);
    for (const row of list(node.pRules?.AkMusicTransitionRule)) retain(row.AkMusicTransitionObject?.segmentID);
    treeTargets(node.AkDecisionTree?.pNodes, retain);
  }
  const selected = [...nodes].filter(([id]) => keep.has(id)),
    objects = Object.fromEntries(selected),
    segments: Segment[] = [],
    stingers = new Map<Id, EventStinger[]>(),
    ids = new Set<Id>();
  for (const [id, n] of selected) {
    for (const m of n.media ?? []) if (m !== 0) ids.add(m);
    for (const s of list(n.pStingers?.CAkStinger)) {
      if (!stingers.has(s.TriggerID)) stingers.set(s.TriggerID, []);
      stingers.get(s.TriggerID)?.push({ container: id, ...s });
    }
    if (n.type === "CAkMusicSegment")
      segments.push({
        id,
        bank: n.bank,
        durationMs: n.fDuration!,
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
      .flatMap((a) => a.idExt === undefined ? [] : stingers.get(a.idExt) ?? []);
  return { events, objects, segments, ids };
}
