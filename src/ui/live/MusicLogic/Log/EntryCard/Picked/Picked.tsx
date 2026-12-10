// The change of game input picked for what follows an entry, if any.
import type { LiveOption, LiveStructure } from "../../../../../../../types/live.d.ts";
import { pickedLabel } from "../../../../view-model.ts";
import * as styles from "./Picked.module.css";

export function Picked({ entry, picked }: { entry: LiveStructure["entries"][number]; picked: LiveOption | null }) {
  return (
    <span role="status" aria-label="Picked option" data-waiting={entry.waiting ? "" : undefined} class={styles.root} hidden={!picked}
      title={picked ? picked.label + (picked.detail ? " — " + picked.detail : "") : ""}>
      {pickedLabel(entry, picked)}
    </span>
  );
}
