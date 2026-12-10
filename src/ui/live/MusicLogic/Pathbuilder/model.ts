import type { Graph } from "../../../../music-logic/pathbuilder/expand.ts";
export function layout(graph: Graph) {
  const columns: number[][] = [],
    row = new Map<number, number>();
  const incoming = new Map<number, number[]>(),
    outgoing = new Map<number, number[]>();
  for (const e of graph.edges) {
    if (!incoming.has(e.segment)) incoming.set(e.segment, []);
    if (!outgoing.has(e.from)) outgoing.set(e.from, []);
    incoming.get(e.segment)!.push(e.from);
    outgoing.get(e.from)!.push(e.segment);
  }
  for (const b of graph.boxes.values()) (columns[b.depth] ??= []).push(b.segment);
  for (const col of columns) col.forEach((id, i) => row.set(id, i));
  for (let sweep = 0; sweep < 4; sweep++) {
    const forward = sweep % 2 === 0;
    for (const col of forward ? columns : [...columns].reverse()) {
      const scores = new Map<number, number>();
      for (const id of col) {
        const adj = (forward ? incoming : outgoing).get(id) ?? [];
        scores.set(id, adj.length ? adj.reduce((v, i) => v + row.get(i)!, 0) / adj.length : row.get(id)!);
      }
      const groups = new Map<number, number[]>();
      for (const id of col) {
        const t = graph.boxes.get(id)!.target;
        if (!groups.has(t)) groups.set(t, []);
        groups.get(t)!.push(id);
      }
      const mean = (g: number[]) => g.reduce((v, id) => v + scores.get(id)!, 0) / g.length;
      col.splice(
        0,
        col.length,
        ...[...groups.values()]
          .sort((a, b) => mean(a) - mean(b))
          .flatMap((g) => g.sort((a, b) => scores.get(a)! - scores.get(b)!)),
      );
      col.forEach((id, i) => row.set(id, i));
    }
  }
  const positions = new Map(
    [...graph.boxes.values()].map((b) => [b.segment, { x: 24 + b.depth * 304, y: 48 + row.get(b.segment)! * 72 }]),
  );
  return {
    row,
    positions,
    width: Math.max(1, columns.length) * 304,
    height: 64 + Math.max(1, ...columns.map((c) => c.length)) * 72,
  };
}
