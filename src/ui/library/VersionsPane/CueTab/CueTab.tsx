// The Versions pane's "This cue" tab: the cue's versions, filtered and
// sorted as `filter` says, the one open (`current`) checked. Filters show
// for long lists or while one is on. Enter in the search jumps to a version
// by number, or else to the first match. Shown, it scrolls the version
// open into view.
import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import type { ChoiceId } from "../../../../catalog/library.ts";
import type { Variation, VariationFilter } from "../../../../catalog/variation-state.ts";
import { filterVariations } from "../../../../catalog/variation-state.ts";
import { countLabel, cueTabFacets, hasActiveFilter, jumpTarget, variationRowModel } from "../../variation-model.ts";
import { PaneSearch } from "../PaneSearch/PaneSearch.tsx";
import { MetaStrip } from "../MetaStrip/MetaStrip.tsx";
import { CueFilters } from "./CueFilters/CueFilters.tsx";
import { VersionRow } from "./VersionRow/VersionRow.tsx";
import * as styles from "./CueTab.module.css";

interface Props {
  items: Variation[];
  current: ChoiceId;
  filter: Readonly<VariationFilter>;
  onFilter: (changes: Partial<VariationFilter>) => void;
  onResetFilter: () => void;
  onSelect: (id: ChoiceId) => void;
}

export function CueTab({ items, current, filter, onFilter, onResetFilter, onSelect }: Props) {
  const facets = cueTabFacets(items, filter);
  const { anyBpm, banks } = facets, multiBank = banks.length > 1;
  // A row's model is worked out once per cue: a cue may have hundreds.
  const rows = useMemo(() => new Map(items.map((item) => [item, variationRowModel(item, { anyBpm, multiBank })])), [items, anyBpm, multiBank]);
  const matched = filterVariations(items, filter);
  // Shown (the pane opened, or this tab or cue came up): the version open
  // is scrolled into view.
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => list.current?.querySelector("label:has(:checked)")?.scrollIntoView?.({ block: "nearest" }), []);
  return (
    <div class={styles.root}>
      {facets.showFilters && (
        <div class={styles.controls}>
          <PaneSearch label="Filter versions" placeholder="Jump # or filter marker, bank…"
            query={filter.query || ""} filtering={hasActiveFilter(filter)} resetTitle="Clear active filters"
            onQuery={(query) => onFilter({ query })} onReset={onResetFilter}
            onEnter={(query) => {
              const target = jumpTarget(query, items, matched);
              if (target == null) return false;
              onSelect(target);
              return true;
            }} />
          <CueFilters facets={facets} filter={filter} onFilter={onFilter} />
        </div>
      )}
      <MetaStrip count={countLabel(matched.length, items.length, "version")} tag={facets.singleBank} />
      <div ref={list} role="radiogroup" aria-label="Cue versions" class={styles.list}>
        {matched.map((item) => (
          <VersionRow key={item.id} id={item.id} row={rows.get(item)!} checked={item.id === current} onSelect={onSelect} />
        ))}
        {!matched.length && <div class={styles.empty}>No matching versions.</div>}
      </div>
    </div>
  );
}
