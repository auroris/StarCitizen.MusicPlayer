// Decision points: where a piece lets the music leave it. A change of game
// input is heard at the next point its transition rule waits for, so the
// view marks them on the piece's seek bar. Read from the catalog only; the
// engine decides the real boundary (see landings in music-session-view.js).
import { cueHash, sourceRule } from "./music-engine-catalog.js";
import { playlistPieces } from "./music-logic.js";

const SYNCS = new Set(["Immediate", "NextBeat", "NextBar", "NextGrid", "NextMarker", "NextUserMarker", "ExitMarker"]);
// More points than this on one piece read as "anywhere".
const DENSE = 160;

export const SYNC_LABEL = {
  Immediate: "at once",
  NextBeat: "at the next beat",
  NextBar: "at the next bar",
  NextGrid: "at the next grid point",
  NextMarker: "at the next cue",
  NextUserMarker: "at the next custom cue",
  ExitMarker: "at the exit cue",
};

// How the rule that leads from a piece to a destination lets the music
// leave: { sync, filter } (a playlist's first piece stands for it; filter
// is the hash of the custom cue name the rule asks for, or null).
export function leaveBy(catalog, segmentId, target) {
  const first = catalog.has(target) ? target : playlistPieces(target, catalog.nodes).find((id) => catalog.has(id));
  const found = first ? catalog.rule(segmentId, first) : null,
    a = found ? sourceRule(found.a) : null;
  return a && SYNCS.has(a.sync) ? { sync: a.sync, filter: a.filter } : { sync: "ExitMarker", filter: null };
}

// The points of one way of leaving between a piece's entry and exit cues, in
// samples from the start of the piece; null when it can leave anywhere.
export function syncPoints(catalog, segmentId, { sync, filter = null }) {
  const s = catalog.segment(segmentId),
    marks = s.marks.filter((m) => sync !== "NextUserMarker" || !filter || cueHash(m.name) === filter).map((m) => m.at),
    within = (list) => [...new Set(list)].filter((t) => t >= s.entry && t <= s.exit).sort((a, b) => a - b);
  if (sync === "Immediate") return null;
  if (sync === "NextBeat" || sync === "NextBar" || sync === "NextGrid") {
    const out = [];
    for (let lo = s.entry; lo <= s.exit; ) {
      const t = catalog.gridPoint(segmentId, sync, s.entry, lo);
      if (t > s.exit) break;
      if (out.push(t) > DENSE) return null;
      lo = t + 1;
    }
    return out;
  }
  if (sync === "NextMarker") return within([s.entry, s.exit, ...marks]);
  if (sync === "NextUserMarker") return within(marks);
  if (sync === "EntryMarker") return [s.entry];
  return [s.exit];
}

// Every point the given ways of leaving allow, the entry and exit cues left
// out (the view marks those anyway).
export function decisionPoints(catalog, segmentId, ways) {
  const s = catalog.segment(segmentId),
    points = new Set(),
    distinct = new Map(ways.map((w) => [w.sync + "|" + (w.filter ?? ""), w]));
  let anywhere = false;
  for (const way of distinct.values()) {
    const list = syncPoints(catalog, segmentId, way);
    if (!list) anywhere = true;
    else for (const t of list) if (t > s.entry && t < s.exit) points.add(t);
  }
  return { anywhere, points: [...points].sort((a, b) => a - b) };
}
