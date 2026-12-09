// What a track list row shows of a cue: its name, cleaned; for a recording
// (a cue made of one), which recording and how much of it the music uses;
// and its badges, with what a comparison marks.
import type { LibraryCue } from "../../../../catalog/library.ts";
import { clean, clock } from "../../../primitives/ui.ts";

export type Change = { newCue: boolean; recordings: number[] } | undefined;
export interface Badge { text: string; title?: string }

export function trackRow(q: LibraryCue, change?: Change) {
  const badges: Badge[] = [];
  if (change?.newCue) badges.push({ text: "New cue" });
  if (change?.recordings.length)
    badges.push({ text: "+" + change.recordings.length + " rec", title: "New recordings: " + change.recordings.join(", ") });
  if (q.choices.length > 1) badges.push({ text: q.choices.length + "v", title: q.choices.length + " versions in this cue" });
  if (q.usedSeconds === undefined) return { name: clean(q.name), detail: null, title: q.name, badges };
  const detail = String(q.id).slice(5) + " · " + q.usedSeconds.toFixed(2) + " s used of " + clock(Math.round(q.duration!));
  return { name: clean(q.name.slice(0, q.name.lastIndexOf(" · "))), detail, title: q.name + "\n" + detail, badges };
}
