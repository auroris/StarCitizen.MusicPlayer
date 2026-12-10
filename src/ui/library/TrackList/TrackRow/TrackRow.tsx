// One track in the list: a radio in a label, showing the cue's name (with
// which recording, for a recording's cue) and its badges. A click picks it;
// the owner decides what picking the picked track again means.
import { memo } from "../../../memo.ts";
import type { LibraryCue } from "../../../../catalog/library.ts";
import { Badge } from "../../../primitives/Badge/Badge.tsx";
import { trackRow, type Change } from "./model.ts";
import * as styles from "./TrackRow.module.css";

interface Props {
  cue: LibraryCue;
  /** What the comparison found new in it, if anything. */
  change: Change;
  /** How many versions it had when shown: a cue given versions later is drawn again. */
  versions: number;
  checked: boolean;
  /** Filtered out: kept, hidden, so that showing it again builds nothing. */
  hidden: boolean;
  onPick: (cue: LibraryCue, row: HTMLInputElement) => void;
}

function Row({ cue, change, checked, hidden, onPick }: Props) {
  const { name, detail, title, badges } = trackRow(cue, change);
  return (
    <label class={styles.root} data-recording={detail ? "" : undefined} title={title} hidden={hidden}>
      <input type="radio" name="library-track" value={String(cue.id)} checked={checked} onClick={(event) => onPick(cue, event.currentTarget)} />
      <span class={styles.name}>{name}{detail && <small>{detail}</small>}</span>
      {badges.length > 0 && <span class={styles.badges}>{badges.map((badge) => <Badge key={badge.text} {...badge} />)}</span>}
    </label>
  );
}
// Typing in the search draws the list on every keystroke: a row whose props
// are the same is left alone.
export const TrackRow = memo(Row);
