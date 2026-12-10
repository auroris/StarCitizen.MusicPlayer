// A destination in "Where next": the music it leads to, the inputs it
// sets, its listening status and when it is heard, with an audition button
// beside it. Pointing at the row says which inputs it would set; pointing at
// the audition gets its audio ready.
import type { KeyedOption } from "../../../../../../types/live.d.ts";
import { heardClass, needsLabel } from "../model.ts";

export function OptionRow({ o, selected, auditioning, onPick, onPoint, onAudition, onConsider }: {
  o: KeyedOption; selected: boolean; auditioning: boolean;
  onPick(): void; onPoint(on: boolean): void; onAudition(): void; onConsider(): void;
}) {
  return (
    <li class="where-next-row arrive">
      <button type="button" class={"where-next-option" + heardClass(o) + (selected ? " selected" : "")} aria-pressed={selected}
        onClick={onPick} onPointerEnter={() => onPoint(true)} onFocus={() => onPoint(true)}
        onPointerLeave={() => onPoint(false)} onBlur={() => onPoint(false)}>
        {o.key ? <span class="live-option-key" aria-hidden="true">{String(o.key)}</span> : null}
        <span class="where-next-main">
          <strong>{o.music || o.label}</strong>
          <span class="where-next-needs">{needsLabel(o) || o.label}</span>
          <span class="where-next-meta">
            {o.status && <span class="where-next-status">{o.status}</span>}
            {o.sync && <span class="where-next-sync">{o.sync}</span>}
          </span>
        </span>
      </button>
      {/* Beside the pick: hear where it leads first. The log is not touched. */}
      <button type="button" class={"where-next-audition" + (auditioning ? " playing" : "")} aria-pressed={auditioning} aria-label={"Audition " + (o.music || o.label)}
        title={auditioning ? "Stop the audition" : "Hear where this leads: a few seconds across the change. The log is not touched."}
        onClick={onAudition} onPointerEnter={onConsider} onFocus={onConsider}>
        {auditioning ? "■" : "▶"}
      </button>
    </li>
  );
}
