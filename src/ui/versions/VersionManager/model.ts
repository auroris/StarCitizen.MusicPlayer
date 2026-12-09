// What Manage versions says: the primary button and the comparison strip.
import { describeVersionEntry, shortVersionLabel, sortVersions } from "../../../catalog/version-list.ts";
import type { InstallRow, VersionInfo } from "../../../catalog/version-store.ts";

export function primaryActionState({
  selected = null,
  activeId = "",
  compareId = "",
  appliedCompareId = "",
  hasLibrary = false,
}: { selected?: ReturnType<typeof describeVersionEntry> | null; activeId?: string; compareId?: string; appliedCompareId?: string; hasLibrary?: boolean } = {}) {
  if (!selected) {
    return { label: "Open Library", disabled: true, mode: "none" };
  }
  if (!hasLibrary || selected.id !== activeId) {
    return {
      label: "Open " + shortVersionLabel(selected),
      disabled: false,
      mode: "open",
    };
  }
  if ((compareId || "") !== (appliedCompareId || "")) {
    return {
      label: compareId ? "Apply comparison" : "Clear comparison",
      disabled: false,
      mode: "compare",
    };
  }
  return { label: "Done", disabled: false, mode: "done" };
}

// The comparison strip: its text pieces ([text, className]) and whether the
// Clear button shows.
type VersionLabel = { channel: string; build: string };
export function compareSummaryModel(selected: VersionLabel | null, baseline: VersionLabel | null, count: number) {
  if (selected && baseline) {
    return {
      parts: [
        ["Highlight additions in", ""],
        [`${selected.channel} ${selected.build}`, "vm-compare-target"],
        ["since", ""],
        [`${baseline.channel} ${baseline.build}`, "vm-compare-base"],
      ],
      clearHidden: false,
    };
  }
  return {
    parts: [[
      selected && count > 1
        ? "No baseline selected — click Compare on another version to highlight new cues & recordings."
        : "Add or import a second version to compare track additions between builds.",
      "",
    ]],
    clearHidden: true,
  };
}

// Everything the dialog shows of the store's state: the rows (newest label
// first), the count over them, the selected and baseline rows, the
// comparison strip and the primary button.
export interface ManagerView {
  versions: VersionInfo[]; installs: InstallRow[]; activeId: string; activeFolder: string; audioAvailable: boolean;
  selectedId: string; compareId: string; appliedCompareId: string; hasLibrary: boolean;
}
export function managerModel(state: ManagerView) {
  const sorted = sortVersions(state.versions);
  const entries = sorted.map((item) => ({
    ...describeVersionEntry(item, {
      installs: state.installs, activeId: state.activeId, activeFolder: state.activeFolder, audioAvailable: state.audioAvailable,
    }),
    // Offered to download: it cannot be exported or removed.
    published: Boolean(item.url),
  }));
  const selected = entries.find((e) => e.id === state.selectedId) ?? null;
  const baseline = entries.find((e) => e.id === state.compareId && e.id !== state.selectedId) ?? null;
  return {
    entries,
    count: entries.length ? `${entries.length} ${state.versions.some((item) => item.url) ? "available" : "saved"}` : "Empty",
    selected,
    baseline,
    summary: compareSummaryModel(selected, baseline, entries.length),
    primary: primaryActionState({
      selected, activeId: state.activeId, compareId: baseline?.id ?? "", appliedCompareId: state.appliedCompareId, hasLibrary: state.hasLibrary,
    }),
  };
}
export type VersionEntry = ReturnType<typeof managerModel>["entries"][number];
