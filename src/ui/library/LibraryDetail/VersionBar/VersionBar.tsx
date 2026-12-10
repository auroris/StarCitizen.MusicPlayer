// The version bar shows the active version and opens the Versions pane.
import type { VersionsTab } from "../../../../state/panes.ts";
import type { ChoiceId } from "../../../../catalog/library.ts";
import type { Variation } from "../../../../catalog/variation-state.ts";
import { adjacentVariation } from "../../../../catalog/variation-state.ts";
import { variationBarModel } from "../../variation-model.ts";
import { VersionPills } from "./VersionPills/VersionPills.tsx";
import { VersionTrigger } from "./VersionTrigger/VersionTrigger.tsx";
import { PaneButtons } from "./PaneButtons/PaneButtons.tsx";
import { Button } from "../../../primitives/Button/Button.tsx";
import * as styles from "./VersionBar.module.css";

interface Props {
  choices: ChoiceId[];
  items: Variation[];
  segmentId: ChoiceId;
  paneOpen: boolean;
  paneTab: VersionsTab;
  sharedCount: number;
  onOpenPane: (tab: VersionsTab) => void;
  onSelect: (id: ChoiceId) => void;
}

export function VersionBar({ choices, items, segmentId, paneOpen, paneTab, sharedCount, onOpenPane, onSelect }: Props) {
  const current = items.find((item) => item.id === segmentId) || items[0];
  const model = variationBarModel({ choices, items, segment: { id: segmentId }, current, paneOpen, paneTab, sharedCount });
  const step = (by: number) => onSelect(adjacentVariation(choices, segmentId, by)!);
  return (
    <div class={styles.root}>
      <div class={styles.bar}>
        {model.layout !== "single" && (
          <>
            <Button size="icon" title="Previous version ([)" aria-label="Previous version" onClick={() => step(-1)}>◀</Button>
            {model.layout === "pills"
              ? <VersionPills pills={model.pills} onSelect={onSelect} />
              : model.trigger && <VersionTrigger trigger={model.trigger} expanded={model.cueTabOpen} onOpen={() => onOpenPane("cue")} />}
            <Button size="icon" title="Next version (])" aria-label="Next version" onClick={() => step(1)}>▶</Button>
          </>
        )}
        {model.inlineMeta != null && <span class={styles.inlineMeta}>{model.inlineMeta}</span>}
        <PaneButtons list={model.listButton} shared={model.sharedButton} cueOpen={model.cueTabOpen} sharedOpen={model.sharedTabOpen}
          onOpen={onOpenPane} />
      </div>
    </div>
  );
}
