// A segmented choice: radios (one id) or checkboxes (`multiple`, a list of
// ids) drawn as a row of buttons. `value` says what is chosen; a pick calls
// `onPick` with the new choice, and the owner decides whether it stands.
import { useState } from "preact/hooks";
import { checkOptions, isChosen, type SegmentOption } from "./model.ts";
import * as styles from "./Segmented.module.css";

interface Common {
  label: string;
  options: readonly SegmentOption[];
  class?: string;
  variant?: "mode" | "filter" | "timing";
  tones?: Readonly<Record<string, "muted" | "cyan" | "amber" | "green">>;
  /** Options that cannot be chosen now. */
  disabled?: readonly string[];
  /** Element ids for options' inputs, where the page's stylesheet needs one. */
  ids?: Readonly<Record<string, string>>;
}
type Props = Common & (
  | { multiple?: false; value: string; onPick: (value: string) => void }
  | { multiple: true; value: readonly string[]; onPick: (value: string[]) => void }
);

let groups = 0;

export function Segmented(props: Props) {
  const { label, options, value, disabled = [], ids = {}, multiple = false } = props;
  checkOptions(options);
  // Not useId(): each island is a render root of its own, and Preact's ids
  // repeat across roots, which would join one island's radios to another's.
  const [name] = useState(() => "segmented-" + ++groups);
  function pick(id: string, checked: boolean) {
    if (props.multiple) props.onPick(options.map(([option]) => option).filter((option) => (option === id ? checked : props.value.includes(option))));
    else props.onPick(id);
  }
  return (
    <div class={[styles.root, props.class].filter(Boolean).join(" ")} data-variant={props.variant} role={multiple ? "group" : "radiogroup"} aria-label={label}>
      {options.map(([id, text, hint]) => (
        <label class={styles.option} data-tone={props.tones?.[id]} title={hint} key={id}>
          <input
            type={multiple ? "checkbox" : "radio"} name={name} value={id} id={ids[id]}
            checked={isChosen(value, id)} disabled={disabled.includes(id)}
            onChange={(event) => pick(id, event.currentTarget.checked)}
          />
          <span>{text}</span>
        </label>
      ))}
    </div>
  );
}
