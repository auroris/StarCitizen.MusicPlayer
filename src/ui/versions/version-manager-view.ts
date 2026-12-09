import { button, el } from "../primitives/ui.ts";

import type { VersionInfo, InstallRow } from "../../catalog/version-store.ts";

export function parseVersionMeta(item: VersionInfo) {
  const label = String(item?.label ?? "");
  const parts = label.split(/\s*\/\s*/);
  const channel = item?.channel || (parts.length > 1 ? parts[0] : "BUILD");
  const build =
    item?.build ?? (parts.length > 1 ? parts.slice(1).join(" / ") : label);
  return {
    id: item.id,
    label,
    channel: String(channel),
    build: String(build),
    cues: Number.isSafeInteger(item?.cues) ? item.cues : null,
    recordings: Number.isSafeInteger(item?.recordings) ? item.recordings : null,
  };
}

export function channelTone(channel: string) {
  const upper = String(channel || "").toUpperCase();
  if (upper === "LIVE") return "live";
  if (upper.includes("PTU")) return "ptu";
  return "other";
}

export function sortVersions(versions: VersionInfo[]) {
  return [...versions].sort((a, b) =>
    String(b.label).localeCompare(String(a.label), undefined, {
      numeric: true,
    }),
  );
}

// A build's dotted number ("4.10.201.48085") as numbers, or null for a build
// without one (such as a hash).
function buildNumbers(item: VersionInfo) {
  const match = parseVersionMeta(item).build.match(/\d+(?:\.\d+)+/);
  return match ? match[0].split(".").map(Number) : null;
}

// Newest build first, whatever its channel: sortVersions orders by label, so
// the channel name would win over the build. Channel breaks ties; builds
// without a number go last.
export function newestFirst(versions: VersionInfo[]) {
  const compare = (a: VersionInfo, b: VersionInfo) => {
    const x = buildNumbers(a), y = buildNumbers(b);
    if (x && !y) return -1;
    if (y && !x) return 1;
    for (let i = 0; x && y && i < Math.max(x.length, y.length); i++) {
      const diff = (y[i] ?? 0) - (x[i] ?? 0);
      if (diff) return diff;
    }
    return String(b.label).localeCompare(String(a.label), undefined, { numeric: true });
  };
  return [...versions].sort(compare);
}

export function shortVersionLabel(meta: { channel: string; build: string }) {
  const build = String(meta.build || "");
  const segments = build.split(".");
  const compactBuild =
    segments.length >= 2 && /^\d+$/.test(segments[0]) && /^\d+$/.test(segments[1])
      ? segments[0] + "." + segments[1]
      : build;
  return [meta.channel, compactBuild].filter(Boolean).join(" ");
}

export function describeVersionEntry(
  item: VersionInfo,
  { installs = [], activeId = "", activeFolder = "", audioAvailable = false }: { installs?: InstallRow[]; activeId?: string; activeFolder?: string; audioAvailable?: boolean } = {},
) {
  const meta = parseVersionMeta(item);
  const isActive = Boolean(activeId && item.id === activeId);
  const matched =
    installs.find((inst) => inst.id === item.id && inst.folder === activeFolder) ??
    installs.find((inst) => inst.id === item.id) ??
    null;
  const hasAudio = isActive ? Boolean(audioAvailable) : Boolean(matched);
  const folder = hasAudio ? (isActive ? activeFolder || matched?.folder || null : matched?.folder || null) : null;

  let subtitle;
  if (item.url) {
    subtitle = "Available to download";
  } else if (hasAudio) {
    subtitle = folder || "Local installation";
  } else if (isActive && matched?.folder) {
    subtitle = "Saved folder unavailable";
  } else if (meta.cues !== null) {
    subtitle = `${meta.cues.toLocaleString()} cues · exported snapshot`;
  } else {
    subtitle = "Exported snapshot";
  }

  return {
    ...meta,
    tone: channelTone(meta.channel),
    isActive,
    hasAudio,
    folder,
    subtitle,
  };
}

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

export function renderVersionManager(
  els: Record<"count" | "populated" | "empty" | "list" | "compareSummary" | "clearCompare" | "status", HTMLElement> & { openBtn: HTMLButtonElement },
  state: { versions: VersionInfo[]; installs: InstallRow[]; activeId: string; activeFolder: string; audioAvailable: boolean;
    selectedId: string; compareId: string; appliedCompareId: string; hasLibrary: boolean; statusMessage: string; statusTone: string; removeArmed: string },
  handlers: { onSelect(id: string): void; onActivate(id: string): void; onToggleCompare(id: string): void;
    onExport(id: string, label: string): void; onRemove(id: string, label: string): void },
) {
  const sorted = sortVersions(state.versions);
  const entries = sorted.map((item) =>
    describeVersionEntry(item, {
      installs: state.installs,
      activeId: state.activeId,
      activeFolder: state.activeFolder,
      audioAvailable: state.audioAvailable,
    }),
  );

  els.count.textContent = entries.length
    ? `${entries.length} ${state.versions.some(item => item.url) ? "available" : "saved"}`
    : "Empty";

  const hasVersions = entries.length > 0;
  els.populated.hidden = !hasVersions;
  els.empty.hidden = hasVersions;

  const selectedEntry = entries.find((e) => e.id === state.selectedId) ?? null;
  const baselineEntry = entries.find((e) => e.id === state.compareId && e.id !== state.selectedId) ?? null;

  const frag = document.createDocumentFragment();
  entries.forEach((entry, index) => {
    const isSelected = entry.id === state.selectedId;
    const isBaseline = Boolean(baselineEntry && entry.id === baselineEntry.id);

    const row = el(
      "div",
      "",
      "vm-row" +
        (isSelected ? " is-selected" : "") +
        (isBaseline ? " is-baseline" : ""),
    );
    row.dataset.versionId = entry.id;

    const info = el("div", "", "vm-row-info");
    info.setAttribute("role", "radio");
    info.setAttribute("aria-checked", String(isSelected));
    info.setAttribute("aria-label", `${entry.channel} ${entry.build}`);
    info.tabIndex = isSelected || (!selectedEntry && index === 0) ? 0 : -1;

    row.addEventListener("click", (event) => {
      if ((event.target as Element).closest("button")) return;
      handlers.onSelect(entry.id);
    });
    row.addEventListener("dblclick", (event) => {
      if ((event.target as Element).closest("button")) return;
      handlers.onActivate(entry.id);
    });
    info.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        handlers.onSelect(entry.id);
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const nextIdx =
          (index + (event.key === "ArrowDown" ? 1 : -1) + entries.length) %
          entries.length;
        const nextId = entries[nextIdx].id;
        handlers.onSelect(nextId);
        els.list.children[nextIdx]?.querySelector<HTMLElement>('[role="radio"]')?.focus();
      }
    });

    const top = el("div", "", "vm-row-top");
    top.append(
      el("span", "", "vm-radio"),
      el("span", entry.channel, `vm-channel vm-channel-${entry.tone}`),
      el("span", entry.build, "vm-build"),
    );
    if (entry.isActive) {
      top.append(el("span", "Open", "vm-pill vm-pill-open"));
    }
    if (isBaseline) {
      top.append(el("span", "Baseline", "vm-pill vm-pill-baseline"));
    }

    const sub = el("div", "", "vm-row-sub");
    sub.append(
      el(
        "span",
        entry.hasAudio ? "Audio" : "Index only",
        "vm-pill " + (entry.hasAudio ? "vm-pill-audio" : "vm-pill-index"),
      ),
    );
    const meta = el("span", entry.subtitle, "vm-meta");
    meta.title = entry.folder || entry.subtitle;
    sub.append(meta);

    info.append(top, sub);

    const actions = el("div", "", "vm-row-actions");
    if (!isSelected && entries.length > 1) {
      const cmp = button(
        isBaseline ? "Comparing ✓" : "Compare",
        () => handlers.onToggleCompare(entry.id),
        "vm-compare-btn" + (isBaseline ? " is-active" : ""),
      );
      cmp.title = isBaseline
        ? "Stop comparing against this version"
        : `Compare ${selectedEntry?.label ?? "selected version"} against ${entry.label}`;
      actions.append(cmp);
    }

    const exp = button(
      "Export",
      () => handlers.onExport(entry.id, entry.label),
      "ghost-btn",
    );
    exp.title = `Export ${entry.label} as JSON`;
    if (!sorted[index].url) actions.append(exp);

    // Armed, the ✕ waits for a second click; the status line says what is lost.
    const armed = !entry.isActive && entry.id === state.removeArmed;
    const remove = button(
      armed ? "Remove?" : "✕",
      () => handlers.onRemove(entry.id, entry.label),
      "ghost-btn vm-remove-btn" + (armed ? " armed" : ""),
    );
    remove.disabled = entry.isActive;
    remove.setAttribute("aria-label", (armed ? "Confirm: Remove " : "Remove ") + entry.label);
    remove.title = entry.isActive
      ? "Cannot remove the currently open version"
      : armed
        ? `Click again to remove ${entry.label}`
        : `Remove ${entry.label} from saved versions`;
    if (!sorted[index].url) actions.append(remove);

    row.append(info, actions);
    frag.append(row);
  });
  els.list.replaceChildren(frag);

  // Directional comparison strip
  const summary = compareSummaryModel(selectedEntry, baselineEntry, entries.length);
  els.compareSummary.replaceChildren(
    ...summary.parts.map(([text, cls]) => el("span", text, cls)),
  );
  els.clearCompare.hidden = summary.clearHidden;

  // Primary footer button
  const primary = primaryActionState({
    selected: selectedEntry,
    activeId: state.activeId,
    compareId: baselineEntry?.id ?? "",
    appliedCompareId: state.appliedCompareId,
    hasLibrary: state.hasLibrary,
  });
  els.openBtn.textContent = primary.label;
  els.openBtn.disabled = primary.disabled;
  els.openBtn.dataset.mode = primary.mode;

  // Footer status
  els.status.textContent = state.statusMessage || "";
  els.status.className = state.statusTone ? `is-${state.statusTone}` : "";
}
