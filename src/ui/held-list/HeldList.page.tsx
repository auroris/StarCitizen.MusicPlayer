// A held list of rows, each with a select and a button, beside a button
// outside it. The spec changes the items with window.setItems(ids).
import { signal } from "@preact/signals";
import { show } from "../testing/page.tsx";
import { useHeldList } from "./use-held-list.ts";

declare global { interface Window { setItems(ids: string[]): void } }
const items = signal<{ id: string; label: string }[]>(["a", "b", "c"].map((id) => ({ id, label: id.toUpperCase() })));
window.setItems = (ids) => (items.value = ids.map((id) => ({ id, label: id.toUpperCase() + "!" })));

function List() {
  const { ref, rows } = useHeldList<{ id: string; label: string }, HTMLUListElement>(items.value, (x) => x.id, { linger: 300 });
  return (
    <ul ref={ref} aria-label="Held" style="padding: 20px; width: 300px">
      {rows.map(({ key, item, gone }) => (
        <li key={key} data-gone={gone ? "" : undefined} data-key={key}>
          <span>{item.label}</span>
          <select aria-label={"Choice " + key}><option>one</option><option>two</option></select>
          <button type="button">{"Go " + key}</button>
        </li>
      ))}
    </ul>
  );
}
show(
  <>
    <List />
    <button type="button" style="margin-top: 200px">Elsewhere</button>
  </>,
);
