// Continue and Finish on an entry's row, with their number keys while it is
// the piece playing. Keyed by option, so a focused button stays itself.
import type { KeyedOption } from "../../../../../../../types/live.d.ts";

export function QuickOptions({ options, selected, onChoose }: {
  options: readonly KeyedOption[]; selected: string | null | undefined; onChoose(id: string): void;
}) {
  return (
    <span class="live-quick">
      {options.map((o) => {
        const on = selected === o.id;
        return (
          <button key={o.id} type="button" class={"live-option" + (on ? " selected" : "")} aria-pressed={on}
            title={o.label + (o.detail ? " — " + o.detail : "")} onClick={() => onChoose(o.id)}>
            {o.key ? <span class="live-option-key" aria-hidden="true">{String(o.key)}</span> : null}
            <span class="live-option-label">{o.label}</span>
          </button>
        );
      })}
    </span>
  );
}
