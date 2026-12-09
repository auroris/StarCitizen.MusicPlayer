// A version in the cue tab: a radio drawn as a row, checked while it is the
// version open. Picking it calls `onSelect` with its id.
import type { ChoiceId } from "../../../../../catalog/library.ts";
import type { variationRowModel } from "../../../variation-model.ts";
import { memo } from "../../../../memo.ts";

interface Props {
  id: ChoiceId;
  row: ReturnType<typeof variationRowModel>;
  checked: boolean;
  onSelect: (id: ChoiceId) => void;
}

export const VersionRow = memo(function VersionRow({ id, row, checked, onSelect }: Props) {
  return (
    <label class="var-row" title={row.title}>
      <input type="radio" name="cue-version" value={String(id)} checked={checked} onChange={() => onSelect(id)} />
      <div class="vr-main">
        <span class="vr-num">{row.num}</span>
        <span class="vr-dur">{row.duration}</span>
        <span class="vr-layers">{row.layers}</span>
        {row.bpm != null && <span class="vr-bpm">{row.bpm}</span>}
      </div>
      {row.note && <div class="vr-meta">{row.note}</div>}
    </label>
  );
});
