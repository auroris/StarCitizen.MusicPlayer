import type { Graph } from "./expand.ts";
import type { Link } from "./links.ts";

type Path = { anchor: number; order: number; links: Link[]; outside: number; cost: number; rows: number[] };
function compare(a: Path, b: Path) {
  const score = a.links.length - b.links.length || a.outside - b.outside || a.cost - b.cost || b.order - a.order;
  if (score) return score;
  for (let i = 0; i < a.rows.length; i++) if (a.rows[i] !== b.rows[i]) return a.rows[i] - b.rows[i];
  return 0;
}
export function findPath(graph: Graph, anchors: number[], to: number, visible: Set<number>, rows: Map<number, number>) {
  const outgoing = new Map<number, Link[]>();
  for (const link of graph.edges) {
    if (!outgoing.has(link.from)) outgoing.set(link.from, []);
    outgoing.get(link.from)!.push(link);
  }
  const visited = new Set<number>();
  let frontier: Path[] = anchors
    .filter((id) => graph.boxes.has(id))
    .map((anchor, order) => ({ anchor, order, links: [], outside: 0, cost: 0, rows: [] }));
  while (frontier.length) {
    const next: Path[] = [];
    for (const p of frontier.sort(compare)) {
      const id = p.links.at(-1)?.segment ?? p.anchor;
      if (visited.has(id)) continue;
      if (id === to) return p;
      visited.add(id);
      for (const link of outgoing.get(id) ?? [])
        if (!visited.has(link.segment))
          next.push({
            ...p,
            links: [...p.links, link],
            outside: p.outside + Number(!visible.has(link.segment)),
            cost: p.cost + link.cost,
            rows: [...p.rows, rows.get(link.segment) ?? 0],
          });
    }
    frontier = next;
  }
  return null;
}
