// A button per version, for a cue with a few; the open one marked.
import type { ChoiceId } from "../../../../../catalog/library.ts";

export interface Pill { id: ChoiceId; label: string; active: boolean; className: string; title: string }

export function VersionPills({ pills, onSelect }: { pills: Pill[]; onSelect: (id: ChoiceId) => void }) {
  return (
    <div class="var-pills">
      {pills.map((pill) => (
        <button key={pill.id} type="button" class={pill.className} aria-pressed={pill.active} title={pill.title} onClick={() => onSelect(pill.id)}>{pill.label}</button>
      ))}
    </div>
  );
}
