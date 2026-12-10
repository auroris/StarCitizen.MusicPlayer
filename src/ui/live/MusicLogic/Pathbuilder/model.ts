import type { Graph } from "../../../../music-logic/pathbuilder/expand.ts";
import type { Link } from "../../../../music-logic/pathbuilder/links.ts";

export function layout(graph: Graph, heard = new Set<number>(), heights = new Map<number, number>()) {
  const row = new Map<number, number>(),
    outgoing = new Map<number, Link[]>(),
    columns = new Map<number, number[]>();
  for (const e of graph.edges) {
    if (!outgoing.has(e.from)) outgoing.set(e.from, []);
    outgoing.get(e.from)!.push(e);
  }
  for (const box of graph.boxes.values()) {
    if (!columns.has(box.depth)) columns.set(box.depth, []);
    columns.get(box.depth)!.push(box.segment);
  }
  const tier = { plays: 0, event: 0, written: 1, other: 2 };
  const continues = (id: number) =>
    (graph.boxes.get(id)?.onward ?? outgoing.get(id)?.map((e) => e.segment) ?? []).some(
      (next) =>
        next !== id && !heard.has(next) && (graph.boxes.get(next)?.depth ?? Infinity) > graph.boxes.get(id)!.depth,
    );
  const compare = (a: Link, b: Link) =>
    tier[a.kind] - tier[b.kind] ||
    Number(continues(b.segment)) - Number(continues(a.segment)) ||
    a.cost - b.cost ||
    Number(heard.has(a.segment)) - Number(heard.has(b.segment)) ||
    a.segment - b.segment;
  for (const [depth, ids] of columns) {
    const occupied = new Set<number>();
    function place(id: number, center: number) {
      if (row.has(id)) return;
      let slot = center;
      for (let offset = 1; occupied.has(slot); offset++) slot = center + (offset % 2 ? -1 : 1) * Math.ceil(offset / 2);
      occupied.add(slot);
      row.set(id, slot);
    }
    // The center parent's preferred continuation gets the center slot first.
    const parents = [...(columns.get(depth - 1) ?? [])].sort((a, b) => Math.abs(row.get(a)!) - Math.abs(row.get(b)!));
    for (const parent of parents) {
      const options = (outgoing.get(parent) ?? [])
        .filter((e) => graph.boxes.get(e.segment)?.depth === depth)
        .sort(compare);
      for (const option of options) place(option.segment, row.get(parent)!);
    }
    for (const id of ids) place(id, 0);
  }
  const rowHeight = new Map<number, number>(),
    centers = new Map<number, number>();
  for (const [id, r] of row) rowHeight.set(r, Math.max(rowHeight.get(r) ?? 56, heights.get(id) ?? 56));
  let height = 48;
  for (const r of [...rowHeight.keys()].sort((a, b) => a - b)) {
    const h = rowHeight.get(r)!;
    centers.set(r, height + h / 2);
    height += h + 16;
  }
  const positions = new Map(
    [...graph.boxes.values()].map((b) => {
      const h = heights.get(b.segment) ?? 56;
      return [b.segment, { x: 24 + b.depth * 304, y: centers.get(row.get(b.segment)!)! - h / 2, height: h }];
    }),
  );
  return { row, positions, width: Math.max(1, columns.size) * 304, height: height + 32 };
}

// Drops leading " · " segments shared by every name, always keeping at least
// the final segment of each name.
export function trimSharedPrefix(names: readonly string[]): { shared: string; short: string[] } {
  if (names.length < 2) return { shared: "", short: [...names] };
  const parts = names.map((n) => n.split(" · "));
  const limit = Math.min(...parts.map((p) => p.length)) - 1;
  let common = 0;
  while (common < limit && parts.every((p) => p[common] === parts[0][common])) common++;
  if (!common) return { shared: "", short: [...names] };
  return {
    shared: parts[0].slice(0, common).join(" · "),
    short: parts.map((p) => p.slice(common).join(" · ")),
  };
}

export function formatRoute(names: readonly string[]): string {
  if (!names.length) return "";
  const { shared, short } = trimSharedPrefix(names);
  return shared ? "Route · " + shared + " — " + short.join(" → ") : "Route · " + names.join(" → ");
}

// Shortens nested family breadcrumbs by dropping any outer breadcrumb's prefix,
// keeping the full path as a tooltip hint.
export function shortBreadcrumbs(entries: readonly (readonly [string, string])[]): (readonly [string, string, string])[] {
  const fulls = entries.map(([, text]) => text);
  return entries.map(([id, text]) => {
    let prefix = "";
    for (const other of fulls) {
      if (other !== text && text.startsWith(other + " · ") && other.length > prefix.length) prefix = other;
    }
    const label = prefix ? text.slice(prefix.length + 3) : text;
    return [id, label, text] as const;
  });
}
