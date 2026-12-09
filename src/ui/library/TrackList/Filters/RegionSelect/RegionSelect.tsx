// The location group the list shows.
export interface RegionOption { label: string; value: string; disabled: boolean }

export function RegionSelect({ options, value, onChange }: { options: RegionOption[]; value: string; onChange: (value: string) => void }) {
  return (
    <select aria-label="Location group" id="region" value={value} onChange={(event) => onChange(event.currentTarget.value)}>
      {options.map((option) => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
    </select>
  );
}
