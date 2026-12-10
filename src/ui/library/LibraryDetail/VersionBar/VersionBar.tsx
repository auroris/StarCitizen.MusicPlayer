// The version bar over the detail panel: back and forward through the
// tracks chosen, the cue's versions (previous and next, and a pill per
// version or one trigger for many), what the open one is, and the buttons
// opening the Versions pane.
import type { VersionsTab } from "../../../../state/panes.ts";
import type { ChoiceId } from "../../../../catalog/library.ts";
import type { Variation } from "../../../../catalog/variation-state.ts";
import type { HistoryControls } from "../../variation-model.ts";
import { adjacentVariation } from "../../../../catalog/variation-state.ts";
import { variationBarModel } from "../../variation-model.ts";
import { HistoryButtons } from "./HistoryButtons/HistoryButtons.tsx";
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
  history: HistoryControls | null;
  onOpenPane: (tab: VersionsTab) => void;
  onSelect: (id: ChoiceId) => void;
}

export function VersionBar({ choices, items, segmentId, paneOpen, paneTab, sharedCount, history, onOpenPane, onSelect }: Props) {
  const current = items.find((item) => item.id === segmentId) || items[0];
  const model = variationBarModel({ choices, items, segment: { id: segmentId }, current, paneOpen, paneTab, sharedCount, history });
  const step = (by: number) => onSelect(adjacentVariation(choices, segmentId, by)!);
  return (
    <div class={styles.root}>
      <div class={styles.bar}>
        {model.history && history && (
          <HistoryButtons
            back={{ disabled: model.history.backDisabled, title: model.history.backTitle }}
            forward={{ disabled: model.history.forwardDisabled, title: model.history.forwardTitle }}
            onBack={history.onBack} onForward={history.onForward} />
        )}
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
