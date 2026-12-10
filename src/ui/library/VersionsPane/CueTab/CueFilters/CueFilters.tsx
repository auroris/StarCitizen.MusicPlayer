// The cue tab's filter selects: soundbank (where there are several), layer
// count, duration, and the sort. Option lists are [label, value] pairs.
import type { VariationFilter } from "../../../../../catalog/variation-state.ts";
import type { cueTabFacets } from "../../../variation-model.ts";
import * as styles from "./CueFilters.module.css";

type Field = "bank" | "layers" | "length" | "sort";
interface Props {
  facets: ReturnType<typeof cueTabFacets>;
  filter: Readonly<VariationFilter>;
  onFilter: (changes: Partial<VariationFilter>) => void;
}

function Select({ label, field, options, value, onFilter }: {
  label: string; field: Field; options: string[][]; value: string; onFilter: Props["onFilter"];
}) {
  return (
    <select class={styles.filter} aria-label={label} value={value} onChange={(event) => onFilter({ [field]: event.currentTarget.value })}>
      {options.map(([text, option]) => <option key={option} value={option}>{text}</option>)}
    </select>
  );
}

export function CueFilters({ facets, filter, onFilter }: Props) {
  return (
    <div class={styles.root}>
      {facets.bankOptions && <Select label="Filter by soundbank" field="bank" options={facets.bankOptions} value={filter.bank || ""} onFilter={onFilter} />}
      <Select label="Filter by layer count" field="layers" options={facets.layerOptions} value={filter.layers || ""} onFilter={onFilter} />
      <Select label="Filter by duration" field="length" options={facets.lengthOptions} value={filter.length || ""} onFilter={onFilter} />
      <Select label="Sort versions" field="sort" options={facets.sortOptions} value={filter.sort || "index"} onFilter={onFilter} />
    </div>
  );
}
