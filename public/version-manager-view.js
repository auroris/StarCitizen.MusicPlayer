import { button, el } from "./ui.js";

export function parseVersionMeta(item) {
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

export function channelTone(channel) {
  const upper = String(channel || "").toUpperCase();
  if (upper === "LIVE") return "live";
  if (upper.includes("PTU")) return "ptu";
  return "other";
}

export function sortVersions(versions) {
  return [...versions].sort((a, b) =>
    String(b.label).localeCompare(String(a.label), undefined, {
      numeric: true,
    }),
  );
}

export function shortVersionLabel(meta) {
  const build = String(meta.build || "");
  const segments = build.split(".");
  const compactBuild =
    segments.length >= 2 && /^\d+$/.test(segments[0]) && /^\d+$/.test(segments[1])
      ? segments[0] + "." + segments[1]
      : build;
  return [meta.channel, compactBuild].filter(Boolean).join(" ");
}

export function describeVersionEntry(
  item,
  { installs = [], activeId = "", activeFolder = "", audioAvailable = false } = {},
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
  if (hasAudio) {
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
} = {}) {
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

export function renderVersionManager(els, state, handlers) {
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
    ? `${entries.length} saved`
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
      if (event.target.closest("button")) return;
      handlers.onSelect(entry.id);
    });
    row.addEventListener("dblclick", (event) => {
      if (event.target.closest("button")) return;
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
        els.list.children[nextIdx]?.querySelector('[role="radio"]')?.focus();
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
    actions.append(exp);

    const remove = button(
      "✕",
      () => handlers.onRemove(entry.id, entry.label),
      "ghost-btn vm-remove-btn",
    );
    remove.disabled = entry.isActive;
    remove.setAttribute("aria-label", `Remove ${entry.label}`);
    remove.title = entry.isActive
      ? "Cannot remove the currently open version"
      : `Remove ${entry.label} from saved versions`;
    actions.append(remove);

    row.append(info, actions);
    frag.append(row);
  });
  els.list.replaceChildren(frag);

  // Directional comparison strip
  els.compareSummary.replaceChildren();
  if (selectedEntry && baselineEntry) {
    els.compareSummary.append(
      el("span", "Highlight additions in"),
      el(
        "span",
        `${selectedEntry.channel} ${selectedEntry.build}`,
        "vm-compare-target",
      ),
      el("span", "since"),
      el(
        "span",
        `${baselineEntry.channel} ${baselineEntry.build}`,
        "vm-compare-base",
      ),
    );
    els.clearCompare.hidden = false;
  } else if (selectedEntry && entries.length > 1) {
    els.compareSummary.append(
      el(
        "span",
        "No baseline selected — click Compare on another version to highlight new cues & recordings.",
      ),
    );
    els.clearCompare.hidden = true;
  } else {
    els.compareSummary.append(
      el(
        "span",
        "Add or import a second version to compare track additions between builds.",
      ),
    );
    els.clearCompare.hidden = true;
  }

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
