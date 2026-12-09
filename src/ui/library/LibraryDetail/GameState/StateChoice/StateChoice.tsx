// A state group: a select of its states, None for none set.
export function StateChoice({ name, label, options, value, onPick }: {
  name: string; label: string; options: [string, string][]; value: string; onPick: (value: string) => void;
}) {
  return (
    <label class="choice" title={name}>
      {label}
      <select aria-label={name} value={value} onChange={(event) => onPick(event.currentTarget.value)}>
        {options.map(([option, text]) => <option key={option} value={option}>{text}</option>)}
      </select>
    </label>
  );
}
