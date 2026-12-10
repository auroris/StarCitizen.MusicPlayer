import type { VersionsTab } from "../../state/panes.ts";
import type { ChoiceId, LibraryCue } from "../../catalog/library.ts";
import type { Variation, VariationFilter, CueHistoryEntry } from "../../catalog/variation-state.ts";
import type { SharedVersion } from "../../catalog/other-cues.ts";
import { shortBankName } from "../../catalog/variation-state.ts";
import { clock } from "../primitives/ui.ts";

export interface HistoryControls {
  canBack: boolean; canForward: boolean; previous?: CueHistoryEntry | null; next?: CueHistoryEntry | null;
  onBack(): void; onForward(): void;
}
export interface VariationBarOptions {
  choices: ChoiceId[]; items: Variation[]; segment: { id: ChoiceId }; current: Variation;
  paneOpen: boolean; paneTab: VersionsTab; sharedCount?: number; history?: HistoryControls | null;
}

// Models for the Versions bar and pane.

export const INLINE_PILL_LIMIT = 8;
export const FILTER_THRESHOLD = 8;
export const SHARED_FILTER_THRESHOLD = 5;

export function formatSummary(item: Variation) {
  return (
    `${clock(item.durationMs / 1000)} · ${item.layers}L` +
    (item.altTakeLayers ? "+" : "") +
    (item.bpm ? ` · ${item.bpm} BPM` : "")
  );
}

export function formatHistoryLabel(entry: CueHistoryEntry | null) {
  if (!entry) return "";
  return entry.total > 1
    ? `${entry.cueName} (#${entry.number})`
    : entry.cueName;
}

export function formatMatchText(shared: number, currentTotal: number, exact: boolean) {
  if (exact) return "Exact";
  return `${shared}/${currentTotal}`;
}

// "12 versions" when nothing is hidden, else "3 of 12".
export const countLabel = (matched: number, total: number, noun: string) =>
  matched === total
    ? `${total} ${noun}${total === 1 ? "" : "s"}`
    : `${matched} of ${total}`;

// ── Versions bar ──

// items: describeVariations(choices, …); current: the item playing.
// layout is "single" (one version), "pills" (a button per version) or
// "trigger" (one button opening the pane, for long lists).
export function variationBarModel({
  choices,
  items,
  segment,
  current,
  paneOpen,
  paneTab,
  sharedCount = 0,
  history = null,
}: VariationBarOptions) {
  const cueTabOpen = paneOpen && paneTab === "cue";
  const sharedTabOpen = paneOpen && paneTab === "shared";
  const count = choices.length;
  const layout =
    count <= 1 ? "single" : count <= INLINE_PILL_LIMIT ? "pills" : "trigger";
  return {
    cueTabOpen,
    sharedTabOpen,
    layout,
    history:
      history && (history.canBack || history.canForward)
        ? {
            backDisabled: !history.canBack,
            backTitle: history.previous
              ? `Back to ${formatHistoryLabel(history.previous)} (Alt+←)`
              : "Back (Alt+←)",
            forwardDisabled: !history.canForward,
            forwardTitle: history.next
              ? `Forward to ${formatHistoryLabel(history.next)} (Alt+→)`
              : "Forward (Alt+→)",
          }
        : null,
    pills:
      layout === "pills"
        ? items.map((item) => ({
            id: item.id,
            label: String(item.number),
            active: item.id === segment.id,
            className:
              "var-pill" +
              (item.id === segment.id ? " active" : ""),
            title:
              `Version #${item.number} · ${formatSummary(item)}` +
              (item.shortBank ? ` · ${item.shortBank}` : ""),
          }))
        : [],
    trigger:
      layout === "trigger"
        ? {
            className: "var-trigger" + (cueTabOpen ? " active-chip" : ""),
            title: `Browse all ${count} versions in this cue`,
            num: `#${current.number} / ${count}`,
            meta: "· " + formatSummary(current),
            caret: cueTabOpen ? "◂" : "▸",
          }
        : null,
    inlineMeta:
      layout === "single"
        ? "1 version · " + formatSummary(current)
        : layout === "pills"
          ? formatSummary(current)
          : null,
    listButton:
      layout === "pills"
        ? {
            className: "ghost-btn var-pane-btn" + (cueTabOpen ? " active-chip" : ""),
            title: `Inspect all ${count} versions in this cue`,
            count: String(count),
          }
        : null,
    sharedButton: {
      className: "ghost-btn var-pane-btn" + (sharedTabOpen ? " active-chip" : ""),
      disabled: sharedCount === 0 && !sharedTabOpen,
      title: sharedCount
        ? `Show ${sharedCount} other cue${sharedCount === 1 ? "" : "s"} sharing audio with this version`
        : "No other cues share audio with this version",
      count: String(sharedCount),
    },
  };
}

// ── Versions pane: this cue ──

export function hasActiveFilter(filter: Partial<VariationFilter>) {
  return Boolean(
    filter.query ||
      filter.bank ||
      filter.layers ||
      filter.length ||
      (filter.sort && filter.sort !== "index"),
  );
}

// What the cue tab's filters offer. Option lists are [label, value] pairs.
export function cueTabFacets(items: Variation[], filter: Partial<VariationFilter>) {
  const banks = [...new Set(items.map((i) => i.bank).filter(Boolean))].sort();
  const anyTakes = items.some((i) => i.altTakeLayers > 0);
  const anyBpm = items.some((i) => i.bpm > 0);
  return {
    banks,
    singleBank:
      banks.length === 1 ? items.find((i) => i.shortBank)?.shortBank || "" : "",
    anyTakes,
    anyBpm,
    showFilters: items.length > FILTER_THRESHOLD || hasActiveFilter(filter),
    bankOptions:
      banks.length > 1
        ? [
            ["All banks (" + banks.length + ")", ""],
            ...banks.map((b) => [shortBankName(b) || b, b]),
          ]
        : null,
    layerOptions: [
      ["All layers", ""],
      ["Multi (2+)", "multi"],
      ["Single", "single"],
      ...(anyTakes ? [["Alt takes", "takes"]] : []),
    ],
    lengthOptions: [
      ["Any length", ""],
      ["< 0:30", "short"],
      ["0:30 – 2:00", "medium"],
      ["> 2:00", "long"],
    ],
    sortOptions: [
      ["Order #", "index"],
      ["Longest", "duration-desc"],
      ["Shortest", "duration-asc"],
      ["Most layers", "layers-desc"],
      ...(anyBpm ? [["Tempo", "bpm-desc"]] : []),
    ],
  };
}

// One row of the cue tab. bpm is null when no version has a tempo (the
// column is left out).
export function variationRowModel(item: Variation, { anyBpm = false, multiBank = false } = {}) {
  return {
    title:
      `Version #${item.number} · ${formatSummary(item)}` +
      (item.shortBank ? ` · ${item.shortBank}` : "") +
      (item.markers.length ? ` · ${item.markers.join(", ")}` : ""),
    num: "#" + item.number,
    duration: clock(item.durationMs / 1000),
    layers: item.layers + "L" + (item.altTakeLayers ? "+" : ""),
    bpm: anyBpm ? (item.bpm ? item.bpm + " BPM" : "") : null,
    note: item.markers.length
      ? item.markers.join(", ")
      : multiBank
        ? item.shortBank || item.id
        : "",
  };
}

// Enter in the search box: "#12" or "12" jumps to that version when it
// exists, otherwise to the first match. null when there is nothing to pick.
export function jumpTarget(query: string, items: Variation[], matched: Variation[]) {
  const numMatch = /^#?(\d+)$/.exec(String(query).trim());
  if (numMatch) {
    const n = parseInt(numMatch[1], 10);
    const direct = items.find((item) => item.number === n);
    if (direct) return direct.id;
  }
  return matched.length ? matched[0].id : null;
}

// ── Versions pane: other cues ──

// A cue that shares audio through a single version.
export function sharedItemModel(cue: LibraryCue, v: SharedVersion, currentTotal: number) {
  const subParts = [];
  if (cue.choices.length > 1) subParts.push(`#${v.number} / ${cue.choices.length}`);
  if (v.durationMs) subParts.push(clock(v.durationMs / 1000));
  if (v.layers) subParts.push(`${v.layers}L`);
  if (v.bpm) subParts.push(`${v.bpm} BPM`);
  return {
    title:
      `${cue.name}` +
      (cue.choices.length > 1 ? ` · Version #${v.number}` : "") +
      ` · ${v.shared} of ${currentTotal} stems shared`,
    match: formatMatchText(v.shared, currentTotal, v.exact),
    sub: subParts.join(" · "),
  };
}

export const sharedVersionTitle = (cue: LibraryCue, v: SharedVersion, currentTotal: number) =>
  `${cue.name} · Version #${v.number} · ${v.shared} of ${currentTotal} stems shared`;
