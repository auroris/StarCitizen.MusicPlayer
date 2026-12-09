// The Versions pane's head: a tab for this cue's versions and one for the
// other cues sharing audio, each with its count, and the collapse button.
import type { VersionsTab } from "../../../../state/panes.ts";
import { Tabs } from "../../../primitives/Tabs/Tabs.tsx";

interface Props {
  tab: VersionsTab;
  versions: number;
  shared: number;
  onTab: (tab: VersionsTab) => void;
  onClose: () => void;
}

const label = (text: string, count: number) => (
  <>
    <span>{text}</span>
    <span class="vp-tab-count">{count}</span>
  </>
);

export function PaneHead({ tab, versions, shared, onTab, onClose }: Props) {
  return (
    <div class="vp-head">
      <Tabs label="Versions" class="vp-tabs" value={tab} onPick={onTab}
        tabs={[{ id: "cue", label: label("This cue", versions) }, { id: "shared", label: label("Other cues", shared) }]} />
      <button type="button" class="icon-btn vp-close" title="Collapse Versions panel (Esc)" aria-label="Collapse Versions panel"
        onClick={onClose}>▸</button>
    </div>
  );
}
