// Above the log: the predicted next track, and which families of history
// lines are shown.
import { Segmented } from "../../../../primitives/Segmented/Segmented.tsx";
import { FAMILIES } from "../../../view-model.ts";

const TONES = { yours: "cyan", game: "muted", system: "amber", logic: "green" } as const;
const OPTIONS = FAMILIES.map((f) => [f.id, f.label, f.title] as const);

export function LogHead({ hidden, next, shown, onShow }: { hidden: boolean; next: string | null; shown: Record<string, boolean>; onShow(ids: string[]): void }) {
  return (
    <div class="live-log-head" hidden={hidden}>
      <div class="live-preview" title="Predicted next track" hidden={!next} aria-label={next ? "Predicted next track: " + next : undefined}>{next ?? ""}</div>
      <Segmented label="Filter" variant="filter" tones={TONES} class="live-filter" multiple options={OPTIONS} value={FAMILIES.filter((f) => shown[f.id]).map((f) => f.id)} onPick={onShow} />
    </div>
  );
}
