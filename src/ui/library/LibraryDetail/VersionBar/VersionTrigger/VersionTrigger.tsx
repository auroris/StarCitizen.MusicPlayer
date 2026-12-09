// For a cue with many versions: the one open, as a button that opens the
// Versions pane on this cue.
interface Props {
  trigger: { className: string; title: string; num: string; meta: string; caret: string };
  expanded: boolean;
  onOpen: () => void;
}

export function VersionTrigger({ trigger, expanded, onOpen }: Props) {
  return (
    <button type="button" class={trigger.className} title={trigger.title} aria-expanded={expanded ? "true" : "false"} onClick={onOpen}>
      <span class="var-trigger-num">{trigger.num}</span>
      <span class="var-trigger-meta">{trigger.meta}</span>
      <span class="var-trigger-caret">{trigger.caret}</span>
    </button>
  );
}
