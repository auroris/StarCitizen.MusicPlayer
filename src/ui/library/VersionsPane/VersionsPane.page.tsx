// The Versions pane on a made-up cue of 40 versions (one long, two banks)
// and six cues sharing its audio, one of them through two versions. The
// fixture keeps the pane's state the way the Library's stores do.
import "../../styles/index.css";
import { signal } from "@preact/signals";
import { show, record } from "../../testing/page.tsx";
import { describeVariations, emptyVariationFilter, type VariationFilter } from "../../../catalog/variation-state.ts";
import type { ChoiceId, LibraryCue } from "../../../catalog/library.ts";
import type { SharedGroup, SharedVersion } from "../../../catalog/other-cues.ts";
import type { VersionsTab } from "../../../state/panes.ts";
import type { PlayableSegment } from "../../../../types/player.d.ts";
import { VersionsPane } from "./VersionsPane.tsx";
import { Sidebar } from "../../shell/Workspace/Sidebar/Sidebar.tsx";

const choices = Array.from({ length: 40 }, (_, i) => "s" + (i + 1));
const items = describeVariations(choices, {
  resolve: (id) => ({
    id, durationMs: (id === "s4" ? 150 : 10) * 1000, bank: id === "s2" ? "MUS_Nyx" : "MUS_Pyro", tracks: [],
  }) as unknown as PlayableSegment,
});
const version = (id: string, number: number, shared: number) =>
  ({ id, number, durationMs: 20000, layers: 2, bpm: 0, shared, currentTotal: 2, targetTotal: 2, exact: shared === 2 }) as unknown as SharedVersion;
const cue = (name: string, versions: number) => ({ id: name, name, choices: Array.from({ length: versions }, (_, i) => name + i) }) as unknown as LibraryCue;
const shared: SharedGroup[] = ["Nyx Calm", "Pyro Combat", "Castra Ambient", "Stanton Drift", "Orison Rain"].map((name, i) => ({
  cue: cue(name, 1), versions: [version(name + "0", 1, i ? 1 : 2)], shared: i ? 1 : 2, currentTotal: 2, exact: !i,
  searchText: name.toLowerCase(),
}));
shared.push({
  cue: cue("Lorville Night", 3), versions: [version("ln1", 2, 1), version("ln2", 3, 1)], shared: 1, currentTotal: 2, exact: false,
  searchText: "lorville night",
});

const tab = signal<VersionsTab>("cue"), open = signal<ChoiceId>("s1"), filter = signal<VariationFilter>(emptyVariationFilter()),
  query = signal(""), expanded = signal(new Set<ChoiceId>());
const selected = record("select"), opened = record("open"), closed = record("close");
const Fixture = () => (
  <Sidebar side="versions" style={{ height: "500px", width: "320px" }}>
    <VersionsPane cueId="cue" segmentId={open.value} items={items} tab={tab.value} shared={shared} filter={filter.value}
      sharedQuery={query.value} expandedShared={expanded.value}
      onTab={(next) => (tab.value = next)} onClose={() => closed()}
      onSelect={(id) => { selected(id); open.value = id; }}
      onFilter={(changes) => (filter.value = { ...filter.value, ...changes })}
      onResetFilter={() => (filter.value = emptyVariationFilter())}
      onSharedQuery={(next) => (query.value = next)}
      onExpandShared={(id, isOpen) => {
        const next = new Set(expanded.value);
        if (isOpen) next.add(id); else next.delete(id);
        expanded.value = next;
      }}
      onOpenCue={(target, id) => opened(target.name, id)} />
  </Sidebar>
);
show(<Fixture />);
