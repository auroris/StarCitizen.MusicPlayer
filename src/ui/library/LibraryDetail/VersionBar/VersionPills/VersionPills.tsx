// A button per version, for a cue with a few; the open one marked.
import type { ChoiceId } from "../../../../../catalog/library.ts";
import { Button } from "../../../../primitives/Button/Button.tsx";

export interface Pill { id: ChoiceId; label: string; active: boolean; title: string }

export function VersionPills({ pills, onSelect }: { pills: Pill[]; onSelect: (id: ChoiceId) => void }) {
  return (
    <div class="var-pills">
      {pills.map((pill) => (
        <Button key={pill.id} class="var-pill" aria-pressed={pill.active} title={pill.title} onClick={() => onSelect(pill.id)}>{pill.label}</Button>
      ))}
    </div>
  );
}
