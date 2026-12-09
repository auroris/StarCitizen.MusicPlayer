// Back and forward through the tracks chosen, with the separator after them.
interface Props {
  back: { disabled: boolean; title: string };
  forward: { disabled: boolean; title: string };
  onBack: () => void;
  onForward: () => void;
}

export function HistoryButtons({ back, forward, onBack, onForward }: Props) {
  return (
    <>
      <div class="var-history">
        <button type="button" class="icon-btn" disabled={back.disabled} title={back.title} aria-label="Previous cue in history" onClick={onBack}>←</button>
        <button type="button" class="icon-btn" disabled={forward.disabled} title={forward.title} aria-label="Next cue in history" onClick={onForward}>→</button>
      </div>
      <span class="bar-sep" />
    </>
  );
}
