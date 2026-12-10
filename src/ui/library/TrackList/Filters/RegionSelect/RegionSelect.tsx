// The location group the list shows.
import * as styles from "./RegionSelect.module.css";

export interface RegionOption { label: string; value: string; disabled: boolean }

export function RegionSelect({ options, value, onChange }: { options: RegionOption[]; value: string; onChange: (value: string) => void }) {
  return (
    <select aria-label="Location group" class={styles.root} value={value} onChange={(event) => onChange(event.currentTarget.value)}>
      {options.map((option) => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
    </select>
  );
}
