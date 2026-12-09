import type { PlayableSegment } from "../../../../../types/player.d.ts";
import type { Catalog } from "../../../../../types/catalog.d.ts";
import { availableTakes } from "../../../../catalog/mix-state.ts";
import { timing } from "../../../../audio/engine.ts";

// Where a click lands along a lane, 0..1; null for a lane with no width.
export function laneFraction(clientX: number, rect: Pick<DOMRect, "left" | "width">) {
  if (!rect.width) return null;
  return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
}

// Playhead offset, as a percentage of the segment.
export const playheadLeft = (position: number, durationMs: number) =>
  Math.min(100, (100000 * position) / durationMs);

// A clip bar's offset and width (at least 0.5), as percentages of the segment.
export const clipGeometry = (tm: { at: number; length: number }, durationMs: number) => ({
  left: (100000 * tm.at) / durationMs,
  width: Math.max(0.5, (100000 * tm.length) / durationMs),
});

export interface ClipBar { left: number; width: number; title: string }
// A recording a layer plays: it can be auditioned, looped (when it has an
// embedded loop) and exported.
export interface Part { sourceID: number; path: string; loops: boolean; channels?: number }
export interface TimelineRowModel { label: string; title: string; clips: ClipBar[]; parts: Part[] }

// A row per layer: the clips of the take it plays, placed along the
// segment, and the recordings among them that have audio (each once).
export function timelineRows(segment: PlayableSegment, media: Catalog["media"], variants: Record<number, number>, audioAvailable: boolean): TimelineRowModel[] {
  const durationMs = segment.durationMs || 1;
  return segment.tracks.map((track, index) => {
    const take = variants[track.id] ?? availableTakes(track, media)[0];
    const clips: ClipBar[] = [], parts: Part[] = [], seen = new Set<number>();
    for (const clip of track.clips.filter((c) => c.trackID === take)) {
      const tm = timing(clip);
      clips.push({ ...clipGeometry(tm, durationMs), title: `Clip ${clip.sourceID} · ${tm.at.toFixed(2)}s (${tm.length.toFixed(2)}s)` });
      if (seen.has(clip.sourceID)) continue;
      seen.add(clip.sourceID);
      const info = media[clip.sourceID], path = clip.audio || info?.audio;
      if (path && audioAvailable) parts.push({ sourceID: clip.sourceID, path, loops: Boolean(info?.loopingInfo), channels: info?.channels });
    }
    return { label: "L" + (index + 1), title: `Layer ${index + 1} · Track ${track.id}`, clips, parts };
  });
}
