// Above the log: the predicted next track, and which families of history
// lines are shown.
import { Segmented } from "../../../../primitives/Segmented/Segmented.tsx";
import { FAMILIES } from "../../../view-model.ts";
import * as styles from "./LogHead.module.css";

const TONES = { yours: "cyan", game: "muted", system: "amber", logic: "green" } as const;
const OPTIONS = FAMILIES.map((f) => [f.id, f.label, f.title] as const);

export function LogHead({ class: placement, hidden, next, shown, onShow }: { class: string; hidden: boolean; next: string | null; shown: Record<string, boolean>; onShow(ids: string[]): void }) {
  return (
    <div class={[styles.root, placement].join(" ")} hidden={hidden}>
      <div class={styles.preview} title="Predicted next track" hidden={!next} aria-label={next ? "Predicted next track: " + next : undefined}>{next ?? ""}</div>
      <Segmented label="Filter" variant="filter" tones={TONES} class={styles.filter} multiple options={OPTIONS} value={FAMILIES.filter((f) => shown[f.id]).map((f) => f.id)} onPick={onShow} />
    </div>
  );
}
