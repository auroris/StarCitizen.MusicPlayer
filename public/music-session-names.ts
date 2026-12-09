// Names the session gives what it plays: game events, a segment's place in
// its container, a voice's track.
import { spaced } from "./value-names.js";

// `names`: event id → event name.
export function eventLabel(names, id) {
  const name = names.get(id);
  return name ? spaced(name) : "Game event";
}
// "Part i of n" among the segments of its parent container.
export function segmentName(nodes, segments, id) {
  const parent = nodes[id]?.parent?.[0],
    kids = (nodes[parent]?.children ?? []).filter((k) => segments.has(k));
  const i = kids.indexOf(id);
  return i >= 0 && kids.length > 1 ? "Part " + (i + 1) + " of " + kids.length : "Part 1";
}
// `label`: the music's name for the target ("" for none).
export function trackName(label, part) {
  return (label || "Music") + " · " + part;
}
