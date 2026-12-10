// The log, newest entry first, under its head.
import { useLive } from "../context.ts";
import { setRoute } from "../../../../music-logic/session/route.ts";
import { predictedNext } from "../../view-model.ts";
import { formatRoute } from "../Pathbuilder/model.ts";
import { Button } from "../../../primitives/Button/Button.tsx";
import { LogHead } from "./LogHead/LogHead.tsx";
import { EntryCard } from "./EntryCard/EntryCard.tsx";
import * as styles from "./Log.module.css";

export function Log({ class: placement }: { class: string }) {
  const { live } = useLive();
  const route = live.pathbuilder.route.value;
  const session = live.pathbuilder.session();
  const ids = live.structure.entryIds.value,
    current = live.structure.field("current").value ?? null,
    nextTrackName = live.structure.field("nextTrackName").value ?? null;
  const next = predictedNext({ current, nextTrackName, entries: ids });
  return (
    <>
      <LogHead class={placement} hidden={!ids.length} next={next} shown={live.families.value} onShow={live.showFamilies} />
      {route && session && <div class={placement}>{formatRoute(route.hops.map(h => session.trackName(h.target,h.segment)))}
        <Button size="icon" variant="ghost" aria-label="Clear planned route" onClick={live.act(() => setRoute(session,[]))}>×</Button></div>}
      <ol class={[styles.root, placement].join(" ")} aria-label="Log" hidden={!ids.length}>
        {ids.map((id, index) => ({ id, index })).reverse().map(({ id, index }) => <EntryCard key={id} id={id} index={index} />)}
      </ol>
    </>
  );
}
