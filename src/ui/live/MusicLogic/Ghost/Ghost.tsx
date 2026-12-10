// The ghost playhead a history line pointed at shows on a seek bar: where it
// happened, with its time, and where its transition lands. `at` null: none.
import { fraction, historyTime } from "../../view-model.ts";

const left = (seconds: number, duration: number) => (fraction(seconds, duration) * 100).toFixed(2) + "%";

export function Ghost({ at, when, duration }: { at: number | null; when?: number | null; duration: number }) {
  return (
    <>
      <span data-marker="history" class="live-ghost" hidden={at == null} style={at == null ? undefined : { left: left(at, duration) }}>
        <span class="live-ghost-time">{at == null ? "" : historyTime(at)}</span>
      </span>
      <span data-marker="history-landing" data-landing="pointed" class="live-tick landing live-ghost-when" hidden={at == null || when == null}
        style={at == null || when == null ? undefined : { left: left(when, duration) }} />
    </>
  );
}
