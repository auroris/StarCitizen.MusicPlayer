// Continue and Finish on an entry's row, with their number keys while it is
// the piece playing. Keyed by option, so a focused button stays itself.
import type { KeyedOption } from "../../../../../../../types/live.d.ts";
import { OptionButton } from "../../../OptionButton/OptionButton.tsx";
import * as styles from "./QuickOptions.module.css";

export function QuickOptions({ options, selected, onChoose }: {
  options: readonly KeyedOption[]; selected: string | null | undefined; onChoose(id: string): void;
}) {
  return (
    <span class={styles.root}>
      {options.map((o) => {
        const on = selected === o.id;
        return (
          <OptionButton key={o.id} label={o.label} number={o.key} selected={on}
            title={o.label + (o.detail ? " — " + o.detail : "")} onClick={() => onChoose(o.id)} />
        );
      })}
    </span>
  );
}
