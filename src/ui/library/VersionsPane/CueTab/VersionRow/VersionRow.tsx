// A version in the cue tab: a radio drawn as a row, checked while it is the
// version open. Picking it calls `onSelect` with its id.
import type { ChoiceId } from "../../../../../catalog/library.ts";
import type { variationRowModel } from "../../../variation-model.ts";
import { memo } from "../../../../memo.ts";
import * as styles from "./VersionRow.module.css";

interface Props {
  id: ChoiceId;
  row: ReturnType<typeof variationRowModel>;
  checked: boolean;
  onSelect: (id: ChoiceId) => void;
}

export const VersionRow = memo(function VersionRow({ id, row, checked, onSelect }: Props) {
  return (
    <label class={styles.root} title={row.title}>
      <input type="radio" name="cue-version" value={String(id)} checked={checked} onChange={() => onSelect(id)} />
      <div class={styles.main}>
        <span class={styles.num}>{row.num}</span>
        <span class={styles.dur}>{row.duration}</span>
        <span class={styles.layers}>{row.layers}</span>
        {row.bpm != null && <span class={styles.bpm}>{row.bpm}</span>}
      </div>
      {row.note && <div class={styles.meta}>{row.note}</div>}
    </label>
  );
});
