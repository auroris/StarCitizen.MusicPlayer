// A destination in "Where next": the music it leads to, the inputs it
// sets, its listening status and when it is heard, with an audition button
// beside it. Pointing at the row says which inputs it would set; pointing at
// the audition gets its audio ready.
import type { KeyedOption } from "../../../../../../types/live.d.ts";
import { listeningHistory, needsLabel } from "../model.ts";
import { buttonProps } from "../../../../primitives/Button/Button.tsx";
import { OptionKey } from "../../OptionKey/OptionKey.tsx";
import * as styles from "./OptionRow.module.css";

export function OptionRow({ o, selected, auditioning, onPick, onPoint, onAudition, onConsider }: {
  o: KeyedOption; selected: boolean; auditioning: boolean;
  onPick(): void; onPoint(on: boolean): void; onAudition(): void; onConsider(): void;
}) {
  return (
    <li class={styles.root}>
      <button {...buttonProps({ class: styles.option })} data-keyed={o.key ? "" : undefined} data-history={listeningHistory(o)} aria-pressed={selected}
        onClick={onPick} onPointerEnter={() => onPoint(true)} onFocus={() => onPoint(true)}
        onPointerLeave={() => onPoint(false)} onBlur={() => onPoint(false)}>
        {o.key ? <OptionKey number={o.key} /> : null}
        <span class={styles.main}>
          <strong>{o.music || o.label}</strong>
          <span class={styles.needs}>{needsLabel(o) || o.label}</span>
          <span class={styles.meta}>
            {o.status && <span>{o.status}</span>}
            {o.sync && <span class={styles.sync}>{o.sync}</span>}
          </span>
        </span>
      </button>
      {/* Beside the pick: hear where it leads first. The log is not touched. */}
      <button {...buttonProps({ class: styles.audition })} aria-pressed={auditioning} aria-label={"Audition " + (o.music || o.label)}
        title={auditioning ? "Stop the audition" : "Hear where this leads: a few seconds across the change. The log is not touched."}
        onClick={onAudition} onPointerEnter={onConsider} onFocus={onConsider}>
        {auditioning ? "■" : "▶"}
      </button>
    </li>
  );
}
