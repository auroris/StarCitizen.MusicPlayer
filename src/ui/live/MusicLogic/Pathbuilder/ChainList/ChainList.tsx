import { useMemo } from "preact/hooks";
import { useLive } from "../../context.ts";
import { Button } from "../../../../primitives/Button/Button.tsx";
import { PLAYLIST } from "../../../../../music-logic/model.ts";
import { ancestors } from "../../../../../audio/wwise.ts";
import { impliedSync } from "../../../../../music-logic/advisor.ts";
import { copySync } from "../../../../../music-logic/session/sync.ts";
import type { families } from "../../../../../music-logic/pathbuilder/families.ts";
import type { Piece } from "../../../../../music-logic/pathbuilder/links.ts";

export function ChainList({
  index,
  query,
  select,
  start,
}: {
  index: ReturnType<typeof families>;
  query: string;
  select(piece: Piece): void;
  start(piece: Piece): void;
}) {
  const s = useLive().live.pathbuilder.session();
  const familyStarts = useMemo(() => {
    const first = new Map<number, number>(),
      counts = new Map<number, number>();
    if (s)
      for (const id of s.segments.keys())
        if (s.catalog.audible(id))
          for (const ancestor of ancestors(id, s.nodes)) {
            if (!first.has(ancestor)) first.set(ancestor, id);
            counts.set(ancestor, (counts.get(ancestor) ?? 0) + 1);
          }
    return { first, counts };
  }, [s]);
  function lookup(id: number) {
    // Descend through authored starts and playlist openings before falling back
    // to a representative of a family that is a pure loop.
    const visited = new Set<number>();
    let member = id;
    while (s && !visited.has(member) && !s.segments.has(member)) {
      visited.add(member);
      const family = index.get(member);
      const next =
        family?.starts[0] ??
        [...s.catalog.openings(member).keys()].find((k) => s.catalog.audible(k)) ??
        family?.members[0];
      if (next == null) break;
      member = next;
    }
    const entry = familyStarts.first.get(member);
    if (entry == null || !s) return null;
    const target = ancestors(entry, s.nodes).find((k) => s.nodes[k].type === PLAYLIST) ?? entry;
    return { segment: entry, target, sync: copySync(impliedSync(entry, s.nodes, s.baseline, s.settings)) };
  }
  return (
    <>
      {[...index.values()]
        .filter((f) => s!.label(f.id).toLowerCase().includes(query.toLowerCase()))
        .map((f) => {
          const piece = lookup(f.starts[0] ?? f.members[0]);
          return (
            piece && (
              <div key={f.id}>
                <Button size="row" onClick={() => select(piece)}>
                  {s!.label(f.id)} · {familyStarts.counts.get(f.id)} songs · {f.starts.length} starts · {f.loops.length}{" "}
                  loops
                </Button>
                {f.starts.length > 1 && (
                  <details>
                    <summary>Starts</summary>
                    {f.starts.map((id) => {
                      const origin = lookup(id);
                      return (
                        origin && (
                          <Button key={id} size="row" onClick={() => select(origin)}>{s!.trackName(origin.target, origin.segment)}</Button>
                        )
                      );
                    })}
                  </details>
                )}
                {f.starts.length > 0 && <Button size="tiny" onClick={() => start(piece)}>Play from start</Button>}
              </div>
            )
          );
        })}
    </>
  );
}
