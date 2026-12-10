import { useMemo, useState } from "preact/hooks";
import { useLive } from "../../context.ts";
import { Button, buttonProps } from "../../../../primitives/Button/Button.tsx";
import { Segmented } from "../../../../primitives/Segmented/Segmented.tsx";
import { PLAYLIST } from "../../../../../music-logic/model.ts";
import { ancestors } from "../../../../../audio/wwise.ts";
import { impliedSync } from "../../../../../music-logic/advisor.ts";
import { copySync } from "../../../../../music-logic/session/sync.ts";
import type { families } from "../../../../../music-logic/pathbuilder/families.ts";
import type { Piece } from "../../../../../music-logic/pathbuilder/links.ts";
import { trimSharedPrefix } from "../model.ts";
import {
  CHAIN_FILTERS,
  chainCountText,
  chainSummary,
  groupChains,
  shortStartName,
  splitChainName,
  type ChainFilter,
  type ChainItem,
  type ChainStart,
} from "./model.ts";
import * as styles from "./ChainList.module.css";

export function ChainList({
  class: placement,
  index,
  query,
  onQuery,
  select,
  start,
}: {
  class?: string;
  index: ReturnType<typeof families>;
  query: string;
  onQuery(value: string): void;
  select(piece: Piece): void;
  start(piece: Piece): void;
}) {
  const s = useLive().live.pathbuilder.session();
  const [filter, setFilter] = useState<ChainFilter>("all");

  const items = useMemo<ChainItem[]>(() => {
    if (!s) return [];
    const first = new Map<number, number>(),
      counts = new Map<number, number>();
    for (const id of s.segments.keys()) {
      if (!s.catalog.audible(id)) continue;
      for (const ancestor of ancestors(id, s.nodes)) {
        if (!first.has(ancestor)) first.set(ancestor, id);
        counts.set(ancestor, (counts.get(ancestor) ?? 0) + 1);
      }
    }
    function lookup(id: number): Piece | null {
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
      const entry = first.get(member);
      if (entry == null || !s) return null;
      const target = ancestors(entry, s.nodes).find((k) => s.nodes[k].type === PLAYLIST) ?? entry;
      return { segment: entry, target, sync: copySync(impliedSync(entry, s.nodes, s.baseline, s.settings)) };
    }

    const raw: ChainItem[] = [];
    for (const f of index.values()) {
      const label = s.label(f.id)?.trim() ?? "";
      const seenStart = new Set<number>();
      const starts: ChainStart[] = [];
      for (const id of f.starts) {
        const origin = lookup(id);
        if (!origin || seenStart.has(origin.segment)) continue;
        seenStart.add(origin.segment);
        starts.push({ id, name: s.trackName(origin.target, origin.segment), piece: origin });
      }
      const primary = starts[0]?.piece ?? lookup(f.members[0]);
      if (!primary) continue;
      const primaryName = starts[0]?.name ?? s.trackName(primary.target, primary.segment);
      const name = label || primaryName;
      const { group, title } = splitChainName(name);
      raw.push({
        id: f.id,
        name,
        group,
        title,
        songs: Math.max(f.members.length, counts.get(f.id) ?? 0),
        loops: f.loops.length,
        hasOpening: starts.length > 0,
        starts,
        primary,
        primaryName,
      });
    }
    const hasNamed = raw.some((item) => Boolean(s.label(item.id)?.trim()));
    return hasNamed ? raw.filter((item) => Boolean(s.label(item.id)?.trim())) : raw;
  }, [s, index]);

  const groups = useMemo(() => groupChains(items, query, filter), [items, query, filter]);
  const shown = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <div class={[styles.root, placement].filter(Boolean).join(" ")}>
      <div class={styles.head}>
        <div>
          <h3 class={styles.heading}>Chains</h3>
          <p class={styles.hint}>Pick a music group to explore its graph, or start playback from its opening.</p>
        </div>
        <span role="status" class={styles.count}>
          {chainCountText(shown, items.length)}
        </span>
      </div>
      <div class={styles.controls}>
        <input
          class={styles.search}
          aria-label="Search"
          placeholder="Search chains or opening songs…"
          value={query}
          onInput={(ev) => onQuery(ev.currentTarget.value)}
        />
        <Segmented
          label="Filter chains"
          variant="filter"
          options={CHAIN_FILTERS}
          value={filter}
          onPick={(value) => setFilter(value as ChainFilter)}
        />
      </div>
      {!groups.length ? (
        <p class={styles.empty}>No matching chains.</p>
      ) : (
        <div class={styles.groups}>
          {groups.map((group) => (
            <section key={group.name || "all"} class={styles.group} aria-label={group.name || "Chains"}>
              {group.name && (
                <h4 class={styles.groupHead}>
                  {group.name}
                  <span class={styles.groupCount}>{group.items.length}</span>
                </h4>
              )}
              <div class={styles.cards}>
                {group.items.map((item) => (
                  <article key={item.id} class={styles.card}>
                    <div class={styles.cardTop}>
                      <button
                        {...buttonProps({ class: styles.explore })}
                        title={item.name}
                        onClick={() => select(item.primary)}
                      >
                        <span class={styles.title}>{item.title}</span>
                        <span class={styles.meta}>{chainSummary(item)}</span>
                        {item.starts.length === 1 && (
                          <span class={styles.opening}>
                            Starts with {shortStartName(item.name, item.group, item.starts[0].name)}
                          </span>
                        )}
                      </button>
                      <Button class={styles.play} variant="ghost" size="tiny" onClick={() => start(item.primary)}>
                        {item.hasOpening ? "Play from start" : "Play"}
                      </Button>
                    </div>
                    {item.starts.length > 1 && (() => {
                      const trimmed = trimSharedPrefix(
                        item.starts.map((o) => shortStartName(item.name, item.group, o.name)),
                      ).short;
                      return (
                        <details class={styles.starts}>
                          <summary>{item.starts.length} starting points</summary>
                          <div class={styles.startList}>
                            {item.starts.map((origin, i) => (
                              <button
                                {...buttonProps({ class: styles.startButton })}
                                key={origin.piece.segment}
                                title={origin.name}
                                onClick={() => select(origin.piece)}
                              >
                                {trimmed[i]}
                              </button>
                            ))}
                          </div>
                        </details>
                      );
                    })()}
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
