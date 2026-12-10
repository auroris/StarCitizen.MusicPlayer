// For a cue with many versions: the one open, as a button that opens the
// Versions pane on this cue.
import { buttonProps } from "../../../../primitives/Button/Button.tsx";
import * as styles from "./VersionTrigger.module.css";

interface Props {
  trigger: { title: string; num: string; meta: string; caret: string };
  expanded: boolean;
  onOpen: () => void;
}

export function VersionTrigger({ trigger, expanded, onOpen }: Props) {
  return (
    <button {...buttonProps({ class: styles.root, active: expanded, "aria-expanded": expanded })} title={trigger.title} onClick={onOpen}>
      <span class={styles.number}>{trigger.num}</span>
      <span class={styles.meta}>{trigger.meta}</span>
      <span class={styles.caret}>{trigger.caret}</span>
    </button>
  );
}
