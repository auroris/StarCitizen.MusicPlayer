// The ghost of the history line pointed at, on the whole log's bar: at its
// entry's offset plus the line's time. Reads the pointed line and that
// entry, so the rest of the top bar is not drawn again for them.
import { useLive } from "../context.ts";
import { shownLines } from "../../view-model.ts";
import { lineKeys } from "../Log/EntryCard/History/model.ts";
import { Ghost } from "../Ghost/Ghost.tsx";

export function TopGhost() {
  const { live } = useLive();
  const pointed = live.pointedLine.value,
    duration = live.structure.field("timeline").value?.duration ?? 0;
  const e = pointed ? live.structure.entry(pointed.entry)?.value : undefined;
  const lines = e ? shownLines(e.history ?? [], live.families.value) : [],
    line = e && pointed ? lines[lineKeys(lines).indexOf(pointed.key)] : undefined;
  if (!e || !line) return <Ghost at={null} duration={duration} />;
  return <Ghost at={e.offset + line.at} when={line.when == null ? null : e.offset + line.when} duration={duration} />;
}
