// The filters over the track list: the comparison (while there is one), the
// search, and the location group with the count beside it.
import type { Browse } from "../../../../state/browse.ts";
import { ComparisonBar } from "./ComparisonBar/ComparisonBar.tsx";
import { SearchRow } from "./SearchRow/SearchRow.tsx";
import { RegionSelect, type RegionOption } from "./RegionSelect/RegionSelect.tsx";
import { Count } from "./Count/Count.tsx";

export function Filters({ browse, regions, onCollapse }: { browse: Browse; regions: RegionOption[]; onCollapse: () => void }) {
  return (
    <div class="sidebar-filters">
      {browse.comparison.value && (
        <ComparisonBar label={browse.comparison.value} addedOnly={browse.addedOnly.value} onAddedOnly={(on) => (browse.addedOnly.value = on)} />
      )}
      <SearchRow query={browse.query.value} onQuery={(text) => (browse.query.value = text)} onCollapse={onCollapse} />
      <div class="sidebar-row">
        <RegionSelect options={regions} value={browse.region.value} onChange={(value) => (browse.region.value = value)} />
        <Count count={browse.visibleCues.value.length} />
      </div>
    </div>
  );
}
