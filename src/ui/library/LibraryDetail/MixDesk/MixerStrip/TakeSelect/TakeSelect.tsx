// A layer's alternate takes, T1, T2, …
export function TakeSelect({ label, takes, active, onTake }: { label: string; takes: number[]; active: number; onTake: (take: number) => void }) {
  return (
    <select class="take-select" aria-label={label + " take"} title={"Select alternate take for " + label} value={String(active)}
      onChange={(event) => onTake(takes[event.currentTarget.selectedIndex])}>
      {takes.map((take, index) => <option key={take} value={String(take)}>{"T" + (index + 1)}</option>)}
    </select>
  );
}
