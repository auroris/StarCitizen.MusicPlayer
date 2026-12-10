// The Versions pane's head: a tab for this cue's versions and one for the
// other cues sharing audio, each with its count, and the collapse button.
import type { VersionsTab } from "../../../../state/panes.ts";
import { Tabs } from "../../../primitives/Tabs/Tabs.tsx";
import { Button } from "../../../primitives/Button/Button.tsx";
import * as styles from "./PaneHead.module.css";

interface Props {
  tab: VersionsTab;
  versions: number;
  shared: number;
  onTab: (tab: VersionsTab) => void;
  onClose: () => void;
}

const label = (text: string, count: number, selected: boolean) => (
  <>
    <span>{text}</span>
    <span class={styles.count} data-selected={selected ? "" : undefined}>{count}</span>
  </>
);

export function PaneHead({ tab, versions, shared, onTab, onClose }: Props) {
  return (
    <div class={styles.root}>
      <Tabs fill label="Versions" class={styles.tabs} value={tab} onPick={onTab}
        tabs={[{ id: "cue", label: label("This cue", versions, tab === "cue") }, { id: "shared", label: label("Other cues", shared, tab === "shared") }]} />
      <Button size="icon" class={styles.close} title="Collapse Versions panel (Esc)" aria-label="Collapse Versions panel"
        onClick={onClose}>▸</Button>
    </div>
  );
}
