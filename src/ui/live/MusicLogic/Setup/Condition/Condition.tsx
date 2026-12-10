// A game condition under Game Inputs: its name and a select of its values.
// `would` names the value the option pointed at in "Where next" would set.
// A focused select is left alone, unless the value it showed went.
import { useLayoutEffect, useRef } from "preact/hooks";
import type { LiveCondition } from "../../../../../../types/live.d.ts";
import * as styles from "./Condition.module.css";

export function Condition({ c, would, gone, showIdle, onChange }: { c: LiveCondition; would: string; gone: boolean; showIdle: boolean; onChange(value: number | null): void }) {
  const select = useRef<HTMLSelectElement | null>(null);
  // The game can set a value this container never tests; show it, not "—".
  const extra = c.value && !c.options.some((o) => o.id === c.value) ? String(c.value) : "";
  const shownExtra = useRef(extra);
  useLayoutEffect(() => {
    const input = select.current!, want = String(c.value ?? ""), swapped = shownExtra.current !== extra;
    shownExtra.current = extra;
    if (input.value !== want && (swapped || input.ownerDocument.activeElement !== input)) input.value = want;
  });
  return (
    <label class={styles.root} data-unset={!c.value ? "" : undefined} data-would-set={would ? "" : undefined} data-show-idle={showIdle ? "" : undefined} data-idle={c.relevant === false ? "" : undefined} data-waiting={c.waiting ? "" : undefined}
      data-gone={gone ? "" : undefined} title={c.waiting ? c.name + " · chosen; it changes at the point “Changes apply” names" : c.name}>
      <span class={styles.name} data-would={would}>{c.name}</span>
      <select ref={select} aria-label={c.name} onChange={(event) => onChange(event.currentTarget.value === "" ? null : Number(event.currentTarget.value))}>
        <option value="">—</option>
        {c.options.map((o) => <option key={o.id} value={String(o.id)} title={o.name}>{o.name}</option>)}
        {extra && <option key={"extra:" + extra} value={extra}>{c.valueName}</option>}
      </select>
    </label>
  );
}
