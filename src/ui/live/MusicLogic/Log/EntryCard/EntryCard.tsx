// A Music Logic log entry: its head, its seek bar, the choice of what
// follows (Continue and Finish, "Where next", the change picked) and its
// history lines. Reads its own entry's signal, so only the cards whose
// entry changed are drawn again.
import { useLive } from "../../context.ts";
import { rowOptions, shownLines } from "../../../view-model.ts";
import { Ghost } from "../../Ghost/Ghost.tsx";
import { EntryHead } from "./EntryHead/EntryHead.tsx";
import { EntrySeek } from "./EntrySeek/EntrySeek.tsx";
import { QuickOptions } from "./QuickOptions/QuickOptions.tsx";
import { Picked } from "./Picked/Picked.tsx";
import { History } from "./History/History.tsx";
import { lineKeys } from "./History/model.ts";
import { OptionButton } from "../../OptionButton/OptionButton.tsx";
import * as styles from "./EntryCard.module.css";

export function EntryCard({ id, index }: { id: string; index: number }) {
  const { live, handlers, moving, removals } = useLive();
  const e = live.structure.entry(id)?.value;
  if (!e) return null;
  const { open, pinned } = live.whereNext.ways.value;
  const lines = shownLines(e.history ?? [], live.families.value);
  const pointed = live.pointedLine.value;
  const ghostLine = pointed?.entry === id ? lines[lineKeys(lines).indexOf(pointed.key)] : undefined;
  const { quick, ways, picked } = rowOptions(e);
  const following = e.state === "current";
  const shownHere = open && (following ? pinned == null : pinned === id);
  return (
    <li data-entry={index + 1} aria-current={following ? "true" : undefined} class={styles.root} data-ahead={e.state === "ahead" ? "" : undefined}>
      <EntryHead entry={e} index={index} onOpenInLibrary={() => handlers.onOpenInLibrary(index)} />
      <EntrySeek entry={e} position={() => moving().entries[id] ?? 0} onSeek={(s) => handlers.onSeek(index, s)}
        ghost={<Ghost at={ghostLine?.at ?? null} when={ghostLine?.when} duration={e.duration} />} />
      <div class={styles.options} role="group" aria-label="Next">
        <QuickOptions options={quick} selected={e.selected} onChoose={(option) => handlers.onChoose(index, option, "soon")} />
        <OptionButton more label={"Where next · " + ways} hidden={!ways}
          aria-expanded={shownHere} title="Every place the music can go from this piece (W)"
          onClick={() => (shownHere ? live.whereNext.hide() : live.whereNext.show(following ? null : id))} />
        <Picked entry={e} picked={picked} />
      </div>
      <History entry={id} lines={lines} removals={removals} pointed={live.pointedLine} onSeek={(at) => handlers.onSeek(index, at)} />
    </li>
  );
}
