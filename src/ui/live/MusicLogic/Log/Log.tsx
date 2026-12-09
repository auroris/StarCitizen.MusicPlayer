// The log, newest entry first, under its head.
import { useLive } from "../context.ts";
import { predictedNext } from "../../view-model.ts";
import { LogHead } from "./LogHead/LogHead.tsx";
import { EntryCard } from "./EntryCard/EntryCard.tsx";

export function Log() {
  const { live } = useLive();
  const ids = live.structure.entryIds.value,
    current = live.structure.field("current").value ?? null,
    nextTrackName = live.structure.field("nextTrackName").value ?? null;
  const next = predictedNext({ current, nextTrackName, entries: ids });
  return (
    <>
      <LogHead hidden={!ids.length} next={next} shown={live.families.value} onShow={live.showFamilies} />
      <ol class="live-log" aria-label="Log" hidden={!ids.length}>
        {ids.map((id, index) => ({ id, index })).reverse().map(({ id, index }) => <EntryCard key={id} id={id} index={index} />)}
      </ol>
    </>
  );
}
