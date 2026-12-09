// Shown while the Library is compared with another index: which one, and
// "Added only", which narrows the list to what is new.
export function ComparisonBar({ label, addedOnly, onAddedOnly }: { label: string; addedOnly: boolean; onAddedOnly: (on: boolean) => void }) {
  return (
    <div id="index-comparison">
      <span id="comparison-label">{"Compared with " + label}</span>
      <label>
        <input type="checkbox" checked={addedOnly} onChange={(event) => onAddedOnly(event.currentTarget.checked)} /> Added only
      </label>
    </div>
  );
}
