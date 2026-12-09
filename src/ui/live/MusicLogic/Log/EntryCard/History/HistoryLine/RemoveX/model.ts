import type { LiveLine, RemovalTrial } from "../../../../../../../../../types/live.d.ts";
import { DEPENDS, removeLabel } from "../../../../../../view-model.ts";

// What a line's × shows: armed, it asks to confirm; a trial that changes the
// music warns, and until a trial, so does a line the music probably depends on.
export function removeX(line: LiveLine, trial: RemovalTrial | null | undefined, armed: boolean) {
  const label = removeLabel(line),
    hint = !trial && !!line.required;
  const said = trial?.substantial ? ". " + trial.note : hint ? ". " + DEPENDS : line.kind === "waiting" ? "" : " from the log";
  return {
    text: armed ? "Remove?" : "×",
    warn: trial ? !!trial.substantial : hint,
    label: armed ? "Confirm: " + label : label,
    title: label + said + (armed ? " Click again to remove." : ""),
  };
}
