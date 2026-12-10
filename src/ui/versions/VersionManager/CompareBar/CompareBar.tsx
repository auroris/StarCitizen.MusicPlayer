// The comparison strip: what is compared with what, or how to start one,
// and Clear while there is one.
import type { compareSummaryModel } from "../model.ts";
import { Button } from "../../../primitives/Button/Button.tsx";

export function CompareBar({ summary, onClear }: { summary: ReturnType<typeof compareSummaryModel>; onClear: () => void }) {
  return (
    <div class="vm-compare-bar">
      <div class="vm-compare-summary">
        {summary.parts.map(([text, kind], i) => <span key={i} data-comparison={kind || undefined}>{text}</span>)}
      </div>
      {!summary.clearHidden && <Button variant="ghost" size="tiny" onClick={onClear}>Clear</Button>}
    </div>
  );
}
