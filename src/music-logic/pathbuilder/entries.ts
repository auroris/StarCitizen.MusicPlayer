import { groupName, impliedSync, switchPath, treeRows, valueName } from "../advisor.ts";
import { PLAYLIST, SEGMENT, SWITCH, groupsOf, resolve } from "../model.ts";
import { copySync } from "../session/sync.ts";
import type { Builder } from "./expand.ts";
import type { Piece } from "./links.ts";
import { describeFamily } from "./families.ts";

export interface Entry extends Piece {
  name: string;
  aliases: string[];
  loop: boolean;
  alternatives: Entry[];
  singleton: boolean;
}
export async function startingPoints(builder: Builder, signal: AbortSignal, publish?: (rows: Entry[]) => void) {
  const s = builder.session,
    root = s.musicRoot;
  if (root == null) return [];
  const pieces = new Map<number, Piece>(),
    edges = new Map<number, Set<number>>();
  const openings = new Set<number>(),
    seen = new Set<number>();
  const pending = [root];
  let slice = performance.now();
  function collect(id: number) {
    if (seen.has(id)) return;
    seen.add(id);
    const node = s.nodes[id];
    if (node?.type !== SEGMENT && node?.type !== PLAYLIST) {
      pending.push(...(node?.children ?? []));
      return;
    }
    if (!s.catalog.audible(id)) return;
    for (const segment of s.catalog.openings(id).keys()) {
      if (!s.catalog.audible(segment)) continue;
      const sync = copySync(impliedSync(segment, s.nodes, s.baseline, s.settings));
      if (resolve(root!, s.nodes, sync, s.settings).target !== id) continue;
      openings.add(segment);
      pieces.set(segment, { target: id, segment, sync });
    }
  }
  while (pending.length) {
    if (signal.aborted) return [];
    collect(pending.pop()!);
    if (performance.now() - slice >= 8) {
      await new Promise<void>((r) => setTimeout(r, 0));
      slice = performance.now();
    }
  }
  for (const [id, piece] of pieces) {
    if (signal.aborted) return [];
    const outgoing = (await builder.scheduled(piece, signal)).filter((e) => e.kind !== "other");
    edges.set(id, new Set(outgoing.map((e) => e.segment)));
    for (const next of outgoing) if (!pieces.has(next.segment)) pieces.set(next.segment, next);
    if (performance.now() - slice >= 8) {
      await new Promise<void>((r) => setTimeout(r, 0));
      slice = performance.now();
    }
  }
  const entries: Entry[] = [];
  const order = new Map([...pieces.keys()].map((id, n) => [id, n]));
  for (const group of describeFamily(root, edges).sources) {
    const id = group.filter((i) => openings.has(i)).sort((a, b) => order.get(a)! - order.get(b)!)[0];
    if (id == null) continue;
    const piece = pieces.get(id)!;
    const aliases: string[] = [];
    const path = switchPath(piece.target, s.nodes);
    path.forEach((parent, i) => {
      const node = s.nodes[parent];
      if (node.type !== SWITCH) return;
      const rows = treeRows(node).filter((row) => row.node === path[i + 1]);
      groupsOf(node).forEach((g, j) => {
        const values = [...new Set(rows.map((row) => row.values[j]).filter(Boolean))].filter(
          (v) =>
            resolve(root, s.nodes, { ...piece.sync, groups: { ...piece.sync.groups, [g]: v } }, s.settings).target ===
            piece.target,
        );
        if (values.length > 1)
          aliases.push(groupName(g, s.settings) + ": " + values.map((v) => valueName(v, g, s.settings)).join(", "));
      });
    });
    entries.push({
      ...piece,
      aliases,
      name: s.trackName(piece.target, id),
      alternatives: [],
      loop: group.length > 1 || !!edges.get(id)?.has(id),
      singleton: !edges.get(id)?.size,
    });
  }
  const rows = new Map<string, Entry>();
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    let level = [entry.segment];
    const reached = new Set(level);
    for (let d = 0; d < 3; d++) {
      level = level.flatMap((i) => [...(edges.get(i) ?? [])]).filter((i) => !reached.has(i));
      for (const i of level) reached.add(i);
    }
    reached.delete(entry.segment);
    const signature = JSON.stringify([...reached].sort((a, b) => a - b));
    const key = Number(entry.singleton) + signature;
    if (signal.aborted) return [];
    if (performance.now() - slice >= 8) {
      publish?.([...rows.values()]);
      await new Promise<void>((r) => setTimeout(r, 0));
      slice = performance.now();
    }
    const first = rows.get(key);
    if (first) first.alternatives.push(entry);
    else rows.set(key, entry);
  }
  return [...rows.values()];
}
