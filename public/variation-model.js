import { availableTakes, isMixDirty } from "./mix-state.js";
import { shortBankName } from "./variation-state.js";
import { clock } from "./ui.js";

// What the Versions bar, the Versions pane, the mix bar and the repair
// banner show, as plain data. variation-view.js builds the DOM from these.

export const INLINE_PILL_LIMIT = 8;
export const FILTER_THRESHOLD = 8;
export const SHARED_FILTER_THRESHOLD = 5;

export function formatSummary(item) {
  return (
    `${clock(item.durationMs / 1000)} · ${item.layers}L` +
    (item.altTakeLayers ? "+" : "") +
    (item.bpm ? ` · ${item.bpm} BPM` : "")
  );
}

export function formatHistoryLabel(entry) {
  if (!entry) return "";
  return entry.total > 1
    ? `${entry.cueName} (#${entry.number})`
    : entry.cueName;
}

export function formatMatchText(shared, currentTotal, exact) {
  if (exact) return "Exact";
  return `${shared}/${currentTotal}`;
}

// "12 versions" when nothing is hidden, else "3 of 12".
export const countLabel = (matched, total, noun) =>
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
}) {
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
            className:
              "var-pill" +
              (item.id === segment.id ? " active" : "") +
              (item.savedCount || item.hasDraft ? " has-mix" : ""),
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

export function hasActiveFilter(filter) {
  return Boolean(
    filter.query ||
      filter.bank ||
      filter.layers ||
      filter.length ||
      filter.onlySaved ||
      (filter.sort && filter.sort !== "index"),
  );
}

// What the cue tab's filters offer. Option lists are [label, value] pairs.
export function cueTabFacets(items, filter) {
  const banks = [...new Set(items.map((i) => i.bank).filter(Boolean))].sort();
  const anyTakes = items.some((i) => i.altTakeLayers > 0);
  const anyBpm = items.some((i) => i.bpm > 0);
  return {
    banks,
    singleBank:
      banks.length === 1 ? items.find((i) => i.shortBank)?.shortBank || "" : "",
    anySaved: items.some((i) => i.savedCount || i.hasDraft),
    anyTakes,
    anyBpm,
    showFilters: items.length > FILTER_THRESHOLD || hasActiveFilter(filter),
    showLocate: items.length > FILTER_THRESHOLD,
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
// column is left out), badge null when the version has no mix.
export function variationRowModel(item, { anyBpm = false, multiBank = false } = {}) {
  return {
    title:
      `Version #${item.number} · ${formatSummary(item)}` +
      (item.shortBank ? ` · ${item.shortBank}` : "") +
      (item.markers.length ? ` · ${item.markers.join(", ")}` : ""),
    num: "#" + item.number,
    duration: clock(item.durationMs / 1000),
    layers: item.layers + "L" + (item.altTakeLayers ? "+" : ""),
    bpm: anyBpm ? (item.bpm ? item.bpm + " BPM" : "") : null,
    badge:
      item.savedCount || item.hasDraft
        ? {
            text: item.savedCount ? "★" + item.savedCount : "•",
            title: item.savedCount
              ? `${item.savedCount} saved mix(es)`
              : "Unsaved mix draft",
          }
        : null,
    note: item.markers.length
      ? item.markers.join(", ")
      : multiBank
        ? item.shortBank || item.id
        : "",
  };
}

// Enter in the search box: "#12" or "12" jumps to that version when it
// exists, otherwise to the first match. null when there is nothing to pick.
export function jumpTarget(query, items, matched) {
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
export function sharedItemModel(cue, v, currentTotal) {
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

export const sharedVersionTitle = (cue, v, currentTotal) =>
  `${cue.name} · Version #${v.number} · ${v.shared} of ${currentTotal} stems shared`;

// ── Mix bar ──

export function mixBarModel({ selected, segment, choices, draft, records, cues, loadedId }) {
  const cueSaved = records.filter((r) => r.cue === selected.id);
  const unlinked = records.filter((r) => !cues.some((q) => q.id === r.cue));
  const activeRecord =
    cueSaved.find((r) => r.id === loadedId) ||
    unlinked.find((r) => r.id === loadedId) ||
    null;
  const dirty = isMixDirty(draft, activeRecord);
  return {
    cueSaved,
    unlinked,
    activeRecord,
    dirty,
    modes: [
      { label: "Original", custom: false, on: draft.custom === false },
      { label: "Custom" + (dirty ? " •" : ""), custom: true, on: draft.custom === true },
    ],
    showReset: Boolean(draft.custom),
    chips: cueSaved.map((rec) => {
      const varIdx = choices.indexOf(rec.base);
      const active = rec.id === loadedId;
      return {
        rec,
        active,
        label:
          rec.name +
          (choices.length > 1 && varIdx >= 0 && rec.base !== segment?.id
            ? ` (#${varIdx + 1})`
            : ""),
        title:
          rec.name +
          (varIdx >= 0 ? ` · Version #${varIdx + 1}` : " · Missing version"),
        showUpdate: active && dirty,
      };
    }),
    saveLabel: activeRecord ? "+ Save as…" : "+ Save mix",
    unlinkedLabel: unlinked.length ? `⚠ ${unlinked.length} unlinked` : "",
  };
}

// ── Repair banner ──

// Layers the draft refers to that the segment no longer has, and the
// segment's tracks whose chosen take is no longer available.
export function missingMixRefs(segment, draft, media) {
  const ids = new Set(segment.tracks.map((t) => t.id));
  const missingLayers = [
    ...new Set([
      ...(draft.sourceTracks || []),
      ...Object.keys(draft.levels),
      ...Object.keys(draft.takes),
      ...draft.mutes,
    ]),
  ].filter((id) => !ids.has(id));

  const missingTakes = segment.tracks
    .map((track, index) => ({
      track,
      index,
      subs: availableTakes(track, media),
    }))
    .filter(
      ({ track, subs }) =>
        Object.hasOwn(draft.takes, track.id) && !subs.includes(draft.takes[track.id]),
    );
  return { missingLayers, missingTakes };
}

// ── Save dialog ──

// What submitting the name does: { action: "invalid", message },
// { action: "close" } when the cue changed meanwhile, or
// { action: "save", name, existing }.
export function validateMixName(value, { isCurrent, lookup, initialId }) {
  const name = String(value).trim();
  if (!name) return { action: "invalid", message: "Enter a mix name." };
  if (!isCurrent()) return { action: "close" };
  const existing = lookup(name);
  if (existing && existing.id !== initialId) {
    return {
      action: "invalid",
      message: "A mix with this name already exists on this cue.",
    };
  }
  return { action: "save", name, existing };
}
