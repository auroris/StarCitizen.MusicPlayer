// The buttons opening the Versions pane on this cue's versions (for a cue
// with a few; with many, the trigger does) or on the other cues sharing
// audio, each with its count.
import type { VersionsTab } from "../../../../../state/panes.ts";

interface PaneButton { className: string; title: string; count: string; disabled?: boolean }
interface Props {
  list: PaneButton | null;
  shared: PaneButton;
  cueOpen: boolean;
  sharedOpen: boolean;
  onOpen: (tab: VersionsTab) => void;
}

function PaneButton({ text, button, expanded, onOpen }: { text: string; button: PaneButton; expanded: boolean; onOpen: () => void }) {
  return (
    <button type="button" class={button.className} title={button.title} disabled={button.disabled} aria-expanded={expanded ? "true" : "false"} onClick={onOpen}>
      <span>{text}</span>
      <span class="var-btn-count">{button.count}</span>
    </button>
  );
}

export function PaneButtons({ list, shared, cueOpen, sharedOpen, onOpen }: Props) {
  return (
    <div class="var-bar-actions">
      {list && <PaneButton text="Versions" button={list} expanded={cueOpen} onOpen={() => onOpen("cue")} />}
      <PaneButton text="Shared" button={shared} expanded={sharedOpen} onOpen={() => onOpen("shared")} />
    </div>
  );
}
