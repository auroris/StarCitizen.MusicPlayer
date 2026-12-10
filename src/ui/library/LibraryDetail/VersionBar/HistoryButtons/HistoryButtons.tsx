// Back and forward through the tracks chosen, with the separator after them.
import { Button } from "../../../../primitives/Button/Button.tsx";
import * as styles from "./HistoryButtons.module.css";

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
        <Button size="icon" disabled={back.disabled} title={back.title} aria-label="Previous cue in history" onClick={onBack}>←</Button>
        <Button size="icon" disabled={forward.disabled} title={forward.title} aria-label="Next cue in history" onClick={onForward}>→</Button>
      </div>
      <span class={styles.separator} />
    </>
  );
}
