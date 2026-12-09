// Names the session gives what it plays: game events, a segment's place in
// its container, a voice's track.
import type { Segment } from "../../../types/catalog.d.ts";
import type { Nodes } from "../../audio/wwise.ts";
import { spaced } from "../../../public/value-names.ts";

// `names`: event id → event name.
export function eventLabel(names: Map<number, string>, id: number) {
  const name = names.get(id);
  return name ? spaced(name) : "Game event";
}
// "Part i of n" among the segments of its parent container.
export function segmentName(nodes: Nodes, segments: Map<number, Segment>, id: number) {
  const parent = nodes[id]?.parent?.[0],
    kids = ((parent != null && nodes[parent]?.children) || []).filter((k) => segments.has(k));
  const i = kids.indexOf(id);
  return i >= 0 && kids.length > 1 ? "Part " + (i + 1) + " of " + kids.length : "Part 1";
}
// `label`: the music's name for the target ("" for none).
export function trackName(label: string, part: string) {
  return (label || "Music") + " · " + part;
}
