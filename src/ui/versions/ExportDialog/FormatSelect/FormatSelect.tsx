// The formats a selection can be saved in.
import * as styles from "./FormatSelect.module.css";

export function FormatSelect({ options, value, disabled, onChange }: {
  options: string[][]; value: string; disabled: boolean; onChange: (value: string) => void;
}) {
  return (
    <label class={styles.root}>
      Format
      <select value={value} disabled={disabled} onChange={(event) => onChange(event.currentTarget.value)}>
        {options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
  );
}
