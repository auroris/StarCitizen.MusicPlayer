import type { HistoryLine, Layers } from "./music-session.d.ts";
import type { parameterSlider } from "../src/ui/primitives/parameter-slider.ts";

export interface LiveNeed { group: number; name: string; value: number; valueName: string }
/** A choice of what happens after a log entry, including Continue and Finish. */
export interface LiveOption {
  id: string;
  kind: string;
  label: string;
  detail: string;
  music?: string;
  needs?: LiveNeed[];
  elsewhere?: boolean;
  sync?: string;
  status?: string;
}
export type KeyedOption = LiveOption & { key: number };
export type LiveLine = HistoryLine;
export interface LiveEntry {
  id: string; name: string; state: string; path: string[]; duration: number; offset: number;
  entry: number; exit: number; position: number; fading: boolean; inLibrary: boolean;
  history: LiveLine[]; layers: Layers; options: LiveOption[];
  selected?: string | null; isDefault: boolean; locked: boolean; waiting: boolean;
  points: { at: number[]; anywhere: boolean }; landings: { at: number; kind: string }[];
}
export interface LiveCondition {
  id: number; name: string; value: number | ""; valueName: string; relevant: boolean;
  options: { id: number; name: string }[]; waiting: boolean;
}
export type LiveParameter = Parameters<typeof parameterSlider>[0] & { id: number; actual: number; waiting: boolean };
export interface LiveSnapshot {
  phase: string; starting: boolean; startEvents: { id: number; name: string }[]; startEvent: number | null;
  inputTiming: string; warning: string | null; audition: { index: number; id: string } | null;
  canUndo: boolean; canRedo: boolean; logKey: string; conditions: LiveCondition[]; parameters: LiveParameter[];
  entries: LiveEntry[]; nextTrackName: string | null; current: { index: number; name: string; position: number; duration: number } | null;
  timeline: { position: number; duration: number; marks: number[] }; canDownload: boolean; busy: string | null;
}
export interface PointedOption { index: number; id: string; when: string }
export interface RemovalTrial { substantial: boolean; note: string; dropped: number }
/** What the Music Logic view shows that changes only when something happens (session/view.ts structure()). */
export type LiveStructure = Omit<LiveSnapshot, "entries" | "current" | "timeline" | "parameters"> & {
  entries: Omit<LiveEntry, "position">[];
  current: Omit<NonNullable<LiveSnapshot["current"]>, "position"> | null;
  timeline: Omit<LiveSnapshot["timeline"], "position">;
  parameters: Omit<LiveParameter, "actual">[];
};
/** What moves with the clock (session/view.ts moving()): positions by entry id, levels as heard by parameter id. */
export interface LiveMoving {
  entries: Record<string, number>; current: number | null; timeline: number; parameters: Record<number, number>;
}
