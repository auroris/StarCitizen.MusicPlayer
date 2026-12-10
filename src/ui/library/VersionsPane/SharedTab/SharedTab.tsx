// The Versions pane's "Other cues" tab: the cues sharing audio with the
// version open, filtered by name. A cue sharing through one version is one
// button; through several, a group that opens to a button per version
// (which groups are open, `expanded`, outlives a redraw). A button opens
// that cue on that version.
import type { ChoiceId, LibraryCue } from "../../../../catalog/library.ts";
import type { Variation } from "../../../../catalog/variation-state.ts";
import type { SharedGroup } from "../../../../catalog/other-cues.ts";
import { filterSharedCues } from "../../../../catalog/other-cues.ts";
import { SHARED_FILTER_THRESHOLD, countLabel, formatMatchText, sharedItemModel, sharedVersionTitle } from "../../variation-model.ts";
import { clock } from "../../../primitives/ui.ts";
import { Badge } from "../../../primitives/Badge/Badge.tsx";
import { PaneSearch } from "../PaneSearch/PaneSearch.tsx";
import { MetaStrip } from "../MetaStrip/MetaStrip.tsx";
import { Button } from "../../../primitives/Button/Button.tsx";

interface Props {
  shared: SharedGroup[];
  query: string;
  expanded: ReadonlySet<ChoiceId>;
  current: Variation | undefined;
  versionsInCue: number;
  onQuery: (query: string) => void;
  onExpand: (id: ChoiceId, open: boolean) => void;
  onOpenCue: (cue: LibraryCue, id: ChoiceId) => void;
}

const Match = ({ text, exact }: { text: string; exact: boolean }) => (
  <span class="shared-match" data-exact={exact ? "" : undefined}>{text}</span>
);

export function SharedTab({ shared, query, expanded, current, versionsInCue, onQuery, onExpand, onOpenCue }: Props) {
  const matched = filterSharedCues(shared, query);
  return (
    <div class="vp-body">
      {(shared.length > SHARED_FILTER_THRESHOLD || query) && (
        <div class="vp-controls">
          <PaneSearch class="shared-search" label="Filter shared cues" placeholder="Filter other cues…" query={query}
            filtering={Boolean(query.trim())} resetTitle="Clear cue filter" onQuery={onQuery} onReset={() => onQuery("")} />
        </div>
      )}
      <MetaStrip count={countLabel(matched.length, shared.length, "cue")}
        tag={versionsInCue > 1 && current ? `for #${current.number}` : undefined} />
      <div class="vp-list shared-list">
        {matched.map(({ cue, versions, shared: most, currentTotal, exact }) => {
          if (versions.length === 1) {
            const v = versions[0], m = sharedItemModel(cue, v, currentTotal);
            return (
              <Button key={cue.id} class="shared-item" title={m.title} onClick={() => onOpenCue(cue, v.id)}>
                <div class="shared-item-head">
                  <span class="shared-name">{cue.name}</span>
                  <Match text={m.match} exact={v.exact} />
                </div>
                {m.sub && <div class="shared-sub">{m.sub}</div>}
              </Button>
            );
          }
          return (
            <details key={cue.id} class="shared-group" open={expanded.has(cue.id)}
              onToggle={(event) => onExpand(cue.id, event.currentTarget.open)}>
              <summary class="shared-group-head" title={`${cue.name} · ${versions.length} matching versions`}>
                <span class="shared-caret">▸</span>
                <span class="shared-name">{cue.name}</span>
                <Badge class="shared-badge" text={`${versions.length}v`} />
                <Match text={formatMatchText(most, currentTotal, exact)} exact={exact} />
              </summary>
              <div class="shared-versions">
                {versions.map((v) => (
                  <Button key={v.id} class="shared-ver-row" title={sharedVersionTitle(cue, v, currentTotal)}
                    onClick={() => onOpenCue(cue, v.id)}>
                    <span class="vr-num">#{v.number}</span>
                    <span class="vr-dur">{clock(v.durationMs / 1000)}</span>
                    <span class="vr-layers">{v.layers}L</span>
                    <Match text={formatMatchText(v.shared, currentTotal, v.exact)} exact={v.exact} />
                  </Button>
                ))}
              </div>
            </details>
          );
        })}
        {!shared.length
          ? <div class="var-empty">No other cues share audio with this version.</div>
          : !matched.length && <div class="var-empty">No matching cues.</div>}
      </div>
    </div>
  );
}
