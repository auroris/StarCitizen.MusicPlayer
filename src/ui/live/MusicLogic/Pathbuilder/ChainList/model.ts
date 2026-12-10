import type { Piece } from "../../../../../music-logic/pathbuilder/links.ts";

export type ChainFilter = "all" | "openings" | "loops";

export const CHAIN_FILTERS: readonly (readonly [ChainFilter, string])[] = [
  ["all", "All"],
  ["openings", "With opening"],
  ["loops", "Loops"],
];

export interface ChainStart {
  id: number;
  name: string;
  piece: Piece;
}

export interface ChainItem {
  id: number;
  name: string;
  group: string;
  title: string;
  songs: number;
  loops: number;
  hasOpening: boolean;
  starts: ChainStart[];
  primary: Piece;
  primaryName: string;
}

export interface ChainGroup {
  name: string;
  items: ChainItem[];
}

export function splitChainName(name: string): { group: string; title: string } {
  const cut = name.indexOf(" · ");
  if (cut < 0) return { group: "", title: name };
  return { group: name.slice(0, cut), title: name.slice(cut + 3) };
}

export function shortStartName(chainName: string, group: string, trackName: string): string {
  if (chainName && trackName.startsWith(chainName + " · ")) return trackName.slice(chainName.length + 3);
  if (group && trackName.startsWith(group + " · ")) return trackName.slice(group.length + 3);
  return trackName;
}

const plural = (count: number, one: string, many = one + "s") =>
  count + " " + (count === 1 ? one : many);

export function chainSummary(item: Pick<ChainItem, "songs" | "loops" | "hasOpening" | "starts">): string {
  const parts = [plural(item.songs, "song")];
  if (item.hasOpening) {
    parts.push(plural(item.starts.length, "opening"));
    if (item.loops > 0) parts.push(plural(item.loops, "loop"));
  } else {
    parts.push("Loops continuously");
  }
  return parts.join(" · ");
}

export function chainCountText(shown: number, total: number): string {
  if (shown === total) return plural(total, "chain");
  return shown + " of " + plural(total, "chain");
}

function matches(item: ChainItem, term: string): boolean {
  if (!term) return true;
  if (item.name.toLowerCase().includes(term)) return true;
  if (item.primaryName.toLowerCase().includes(term)) return true;
  return item.starts.some((s) => s.name.toLowerCase().includes(term));
}

export function groupChains(items: ChainItem[], query: string, filter: ChainFilter = "all"): ChainGroup[] {
  const term = query.trim().toLowerCase();
  const visible = items.filter((item) => {
    if (filter === "openings" && !item.hasOpening) return false;
    if (filter === "loops" && item.hasOpening) return false;
    return matches(item, term);
  });
  if (!visible.length) return [];

  const sorted = [...visible].sort(
    (a, b) =>
      Number(b.hasOpening) - Number(a.hasOpening) ||
      a.title.localeCompare(b.title) ||
      a.name.localeCompare(b.name),
  );

  const hasGroups = sorted.some((item) => item.group !== "");
  if (!hasGroups) return [{ name: "", items: sorted }];

  const buckets = new Map<string, ChainItem[]>();
  for (const item of sorted) {
    const bucket = item.group || "Other";
    if (!buckets.has(bucket)) buckets.set(bucket, []);
    buckets.get(bucket)!.push(item);
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => {
      if (a === "Other") return 1;
      if (b === "Other") return -1;
      return a.localeCompare(b);
    })
    .map(([name, groupItems]) => ({ name, items: groupItems }));
}
