// For a cue with many versions: the one open, as a button that opens the
// Versions pane on this cue.
import { Button } from "../../../../primitives/Button/Button.tsx";

interface Props {
  trigger: { title: string; num: string; meta: string; caret: string };
  expanded: boolean;
  onOpen: () => void;
}

export function VersionTrigger({ trigger, expanded, onOpen }: Props) {
  return (
    <Button class="var-trigger" title={trigger.title} active={expanded} aria-expanded={expanded} onClick={onOpen}>
      <span class="var-trigger-num">{trigger.num}</span>
      <span class="var-trigger-meta">{trigger.meta}</span>
      <span class="var-trigger-caret">{trigger.caret}</span>
    </Button>
  );
}
