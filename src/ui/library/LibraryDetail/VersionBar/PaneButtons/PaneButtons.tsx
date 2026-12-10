// The buttons opening the Versions pane on this cue's versions (for a cue
// with a few; with many, the trigger does) or on the other cues sharing
// audio, each with its count.
import type { VersionsTab } from "../../../../../state/panes.ts";
import { buttonProps } from "../../../../primitives/Button/Button.tsx";
import * as styles from "./PaneButtons.module.css";

interface PaneButton { title: string; count: string; disabled?: boolean }
interface Props {
  list: PaneButton | null;
  shared: PaneButton;
  cueOpen: boolean;
  sharedOpen: boolean;
  onOpen: (tab: VersionsTab) => void;
}

function PaneButton({ text, button, expanded, onOpen }: { text: string; button: PaneButton; expanded: boolean; onOpen: () => void }) {
  return (
    <button {...buttonProps({ class: styles.paneBtn, variant: "ghost", active: expanded, "aria-expanded": expanded })}
      title={button.title} disabled={button.disabled} onClick={onOpen}>
      <span>{text}</span>
      <span class={styles.btnCount}>{button.count}</span>
    </button>
  );
}

export function PaneButtons({ list, shared, cueOpen, sharedOpen, onOpen }: Props) {
  return (
    <div class={styles.root}>
      {list && <PaneButton text="Versions" button={list} expanded={cueOpen} onOpen={() => onOpen("cue")} />}
      <PaneButton text="Shared" button={shared} expanded={sharedOpen} onOpen={() => onOpen("shared")} />
    </div>
  );
}
