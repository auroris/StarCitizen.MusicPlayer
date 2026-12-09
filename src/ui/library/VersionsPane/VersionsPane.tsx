// The Versions pane, docked right of the detail panel: this cue's versions
// (CueTab) or the other cues sharing audio with the version open
// (SharedTab), under a head with the tabs and the collapse button.
// `VersionsPane` draws what it is given; `LibraryVersionsPane` connects it
// to the Library's selection and the panes store, and draws nothing while
// the pane is closed or no segment is open. A tab keeps its list's scroll
// while the cue and tab stand; another cue or tab starts at the top.
import type { VersionsTab } from "../../../state/panes.ts";
import type { Panes, Selection } from "../../../../types/library-ui.d.ts";
import type { ChoiceId, LibraryCue } from "../../../catalog/library.ts";
import type { Variation, VariationFilter } from "../../../catalog/variation-state.ts";
import type { SharedGroup } from "../../../catalog/other-cues.ts";
import { PaneHead } from "./PaneHead/PaneHead.tsx";
import { CueTab } from "./CueTab/CueTab.tsx";
import { SharedTab } from "./SharedTab/SharedTab.tsx";

export interface VersionsPaneProps {
  cueId: ChoiceId;
  segmentId: ChoiceId;
  items: Variation[];
  tab: VersionsTab;
  shared: SharedGroup[];
  filter: Readonly<VariationFilter>;
  sharedQuery: string;
  expandedShared: ReadonlySet<ChoiceId>;
  onTab: (tab: VersionsTab) => void;
  onClose: () => void;
  onSelect: (id: ChoiceId) => void;
  onFilter: (changes: Partial<VariationFilter>) => void;
  onResetFilter: () => void;
  onSharedQuery: (query: string) => void;
  onExpandShared: (id: ChoiceId, open: boolean) => void;
  onOpenCue: (cue: LibraryCue, id: ChoiceId) => void;
}

export function VersionsPane(props: VersionsPaneProps) {
  const { cueId, segmentId, items, tab, shared } = props;
  const current = items.find((item) => item.id === segmentId) ?? items[0];
  return (
    <>
      <PaneHead tab={tab} versions={items.length} shared={shared.length} onTab={props.onTab} onClose={props.onClose} />
      {tab === "shared"
        ? <SharedTab key={JSON.stringify([cueId, tab])} shared={shared} query={props.sharedQuery} expanded={props.expandedShared}
            current={current} versionsInCue={items.length} onQuery={props.onSharedQuery} onExpand={props.onExpandShared}
            onOpenCue={props.onOpenCue} />
        : <CueTab key={JSON.stringify([cueId, tab])} items={items} current={segmentId} filter={props.filter}
            onFilter={props.onFilter} onResetFilter={props.onResetFilter} onSelect={props.onSelect} />}
    </>
  );
}

export interface LibraryVersionsPaneProps {
  selection: Selection;
  panes: Panes;
  /** The open cue's versions, described (the same object while the cue stands). */
  describe: () => Variation[];
  onSelect: (id: ChoiceId) => void;
}

export function LibraryVersionsPane({ selection, panes, describe, onSelect }: LibraryVersionsPaneProps) {
  void [selection.news.value, selection.paneNews.value];
  const { selected, segment } = selection;
  if (!panes.open || !selected || !segment) return null;
  return (
    <VersionsPane cueId={selected.id} segmentId={segment.id} items={describe()} tab={panes.tab} shared={selection.getSharedCues()}
      filter={selection.varFilter} sharedQuery={selection.sharedQuery} expandedShared={selection.expandedShared}
      onTab={panes.selectTab} onClose={panes.close} onSelect={onSelect} onFilter={selection.setVarFilter}
      onResetFilter={selection.resetVarFilter} onSharedQuery={selection.setSharedQuery}
      onExpandShared={selection.setSharedExpanded} onOpenCue={(cue, id) => selection.choose(cue, id)} />
  );
}
