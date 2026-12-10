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
import { buttonProps } from "../../../primitives/Button/Button.tsx";
import * as styles from "./SharedTab.module.css";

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
  <span class={styles.match} data-exact={exact ? "" : undefined}>{text}</span>
);

export function SharedTab({ shared, query, expanded, current, versionsInCue, onQuery, onExpand, onOpenCue }: Props) {
  const matched = filterSharedCues(shared, query);
  return (
    <div class={styles.root}>
      {(shared.length > SHARED_FILTER_THRESHOLD || query) && (
        <div class={styles.controls}>
          <PaneSearch label="Filter shared cues" placeholder="Filter other cues…" query={query}
            filtering={Boolean(query.trim())} resetTitle="Clear cue filter" onQuery={onQuery} onReset={() => onQuery("")} />
        </div>
      )}
      <MetaStrip count={countLabel(matched.length, shared.length, "cue")}
        tag={versionsInCue > 1 && current ? `for #${current.number}` : undefined} />
      <div class={styles.list}>
        {matched.map(({ cue, versions, shared: most, currentTotal, exact }) => {
          if (versions.length === 1) {
            const v = versions[0], m = sharedItemModel(cue, v, currentTotal);
            return (
              <button {...buttonProps({ class: styles.item })} key={cue.id} title={m.title} onClick={() => onOpenCue(cue, v.id)}>
                <div class={styles.itemHead}>
                  <span class={styles.name}>{cue.name}</span>
                  <Match text={m.match} exact={v.exact} />
                </div>
                {m.sub && <div class={styles.sub}>{m.sub}</div>}
              </button>
            );
          }
          return (
            <details key={cue.id} class={styles.group} open={expanded.has(cue.id)}
              onToggle={(event) => onExpand(cue.id, event.currentTarget.open)}>
              <summary class={styles.groupHead} title={`${cue.name} · ${versions.length} matching versions`}>
                <span class={styles.caret}>▸</span>
                <span class={styles.name}>{cue.name}</span>
                <Badge class={styles.badge} text={`${versions.length}v`} />
                <Match text={formatMatchText(most, currentTotal, exact)} exact={exact} />
              </summary>
              <div class={styles.versions}>
                {versions.map((v) => (
                  <button {...buttonProps({ class: styles.verRow })} key={v.id} title={sharedVersionTitle(cue, v, currentTotal)}
                    onClick={() => onOpenCue(cue, v.id)}>
                    <span class={styles.number}>#{v.number}</span>
                    <span class={styles.dur}>{clock(v.durationMs / 1000)}</span>
                    <span class={styles.layers}>{v.layers}L</span>
                    <Match text={formatMatchText(v.shared, currentTotal, v.exact)} exact={v.exact} />
                  </button>
                ))}
              </div>
            </details>
          );
        })}
        {!shared.length
          ? <div class={styles.empty}>No other cues share audio with this version.</div>
          : !matched.length && <div class={styles.empty}>No matching cues.</div>}
      </div>
    </div>
  );
}
