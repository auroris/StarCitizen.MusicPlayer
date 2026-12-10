// Where a piece can be left, over its seek bar: its entry and exit cues, the
// decision points between them (or a band where it can be left anywhere),
// and where a change is (or would be) heard.
import type { LiveStructure } from "../../../../../../../../types/live.d.ts";
import { LANDINGS, fraction } from "../../../../../view-model.ts";
import { Tick } from "../../../../Tick/Tick.tsx";
import * as styles from "./Ticks.module.css";

type Entry = LiveStructure["entries"][number];
const pct = (f: number) => (f * 100).toFixed(2) + "%";

export function Ticks({ entry: e }: { entry: Pick<Entry, "duration" | "entry" | "exit" | "points" | "landings"> }) {
  const at = (seconds: number) => fraction(seconds, e.duration);
  const points = e.points?.at ?? [];
  return (
    <>
      <span data-marker="anywhere" class={styles.anywhere} hidden={!(e.points?.anywhere && e.duration)}
        style={{ left: pct(at(e.entry)), width: pct(Math.max(0, at(e.exit || e.duration) - at(e.entry))) }} />
      <span class={styles.points}>
        {points.map((t, i) => <Tick key={i} marker="decision" style={{ left: pct(at(t)) }} />)}
      </span>
      <Tick marker="entry" hidden={!(e.duration && e.entry > 0)} style={{ left: pct(at(e.entry)) }} />
      <Tick marker="exit" hidden={!(e.duration && e.exit > 0 && e.exit < e.duration)} style={{ left: pct(at(e.exit)) }} />
      {LANDINGS.map((kind) => {
        const hit = (e.landings ?? []).find((l) => l.kind === kind);
        return <Tick key={kind} landing={kind} hidden={!hit} style={hit ? { left: pct(at(hit.at)) } : undefined} />;
      })}
    </>
  );
}
