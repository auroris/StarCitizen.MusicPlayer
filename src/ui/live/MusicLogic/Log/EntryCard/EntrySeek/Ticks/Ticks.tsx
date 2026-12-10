// Where a piece can be left, over its seek bar: its entry and exit cues, the
// decision points between them (or a band where it can be left anywhere),
// and where a change is (or would be) heard.
import type { LiveStructure } from "../../../../../../../../types/live.d.ts";
import { LANDINGS, fraction } from "../../../../../view-model.ts";

type Entry = LiveStructure["entries"][number];
const pct = (f: number) => (f * 100).toFixed(2) + "%";

export function Ticks({ entry: e }: { entry: Pick<Entry, "duration" | "entry" | "exit" | "points" | "landings"> }) {
  const at = (seconds: number) => fraction(seconds, e.duration);
  const points = e.points?.at ?? [];
  return (
    <>
      <span data-marker="anywhere" class="live-anywhere" hidden={!(e.points?.anywhere && e.duration)}
        style={{ left: pct(at(e.entry)), width: pct(Math.max(0, at(e.exit || e.duration) - at(e.entry))) }} />
      <span class="live-points">
        {points.map((t, i) => <span key={i} data-marker="decision" class="live-tick point" style={{ left: pct(at(t)) }} />)}
      </span>
      <span data-marker="entry" class="live-tick entry" hidden={!(e.duration && e.entry > 0)} style={{ left: pct(at(e.entry)) }} />
      <span data-marker="exit" class="live-tick exit" hidden={!(e.duration && e.exit > 0 && e.exit < e.duration)} style={{ left: pct(at(e.exit)) }} />
      {LANDINGS.map((kind) => {
        const hit = (e.landings ?? []).find((l) => l.kind === kind);
        return <span key={kind} data-landing={kind} class={"live-tick landing " + kind} hidden={!hit} style={hit ? { left: pct(at(hit.at)) } : undefined} />;
      })}
    </>
  );
}
