// For a cue with many versions: the one open, as a button that opens the
// Versions pane on this cue.
import { Button } from "../../../../primitives/Button/Button.tsx";
import * as styles from "./VersionTrigger.module.css";

interface Props {
  trigger: { title: string; num: string; meta: string; caret: string };
  expanded: boolean;
  onOpen: () => void;
}

export function VersionTrigger({ trigger, expanded, onOpen }: Props) {
  return (
    <Button class={styles.root} title={trigger.title} active={expanded} aria-expanded={expanded} onClick={onOpen}>
      <span class={styles.number}>{trigger.num}</span>
      <span class={styles.meta}>{trigger.meta}</span>
      <span class={styles.caret}>{trigger.caret}</span>
    </Button>
  );
}
