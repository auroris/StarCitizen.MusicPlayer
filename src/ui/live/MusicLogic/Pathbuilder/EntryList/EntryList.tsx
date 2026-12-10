import type { Entry } from "../../../../../music-logic/pathbuilder/entries.ts";
import { Button } from "../../../../primitives/Button/Button.tsx";

export function EntryList({
  entries,
  query,
  every,
  select,
}: {
  entries: Entry[] | null;
  query: string;
  every: boolean;
  select(row: Entry): void;
}) {
  if (!entries) return <p>Finding starting points…</p>;
  const groups = new Map<string, Entry[][]>();
  const seen = new Set<string>();
  for (const row of entries) {
    if (!every && row.singleton) continue;
    const matches = [row, ...row.alternatives].filter((r) => {
      if (![r.name, ...r.aliases].join(" ").toLowerCase().includes(query.toLowerCase())) return false;
      const title = r.name.trim().toLowerCase();
      if (seen.has(title)) return false;
      seen.add(title);
      return true;
    });
    if (!matches.length) continue;
    const group = matches[0].name.split(" · ")[0];
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(matches);
  }
  function button(r: Entry) {
    return <Button key={r.segment} size="row" onClick={() => select(r)}>{r.name}</Button>;
  }
  if (!groups.size) return <p>No matching starting points.</p>;
  return (
    <>
      {[...groups].map(([group, rows]) => (
        <section key={group} aria-label={group}>
          <h4>{group}</h4>
          {rows.map(([first, ...others]) => (
            <div key={first.segment}>
              {button(first)}
              {others.length > 0 && (
                <details>
                  <summary>and {others.length} more that lead the same way</summary>
                  {others.map(button)}
                </details>
              )}
            </div>
          ))}
        </section>
      ))}
    </>
  );
}
