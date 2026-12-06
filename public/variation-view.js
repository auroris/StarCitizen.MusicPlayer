import { availableTakes, isMixDirty } from "./mix-state.js";
import {
  describeVariations,
  filterVariations,
  adjacentVariation,
  randomVariation,
} from "./variation-state.js";
import { filterSharedCues } from "./other-cues.js";
import { el, button, select, clock, $, status } from "./ui.js";

const INLINE_PILL_LIMIT = 8;
const FILTER_THRESHOLD = 8;
const SHARED_FILTER_THRESHOLD = 5;

function formatSummary(item) {
  return (
    `${clock(item.durationMs / 1000)} · ${item.layers}L` +
    (item.altTakeLayers ? "+" : "") +
    (item.bpm ? ` · ${item.bpm} BPM` : "")
  );
}

function formatHistoryLabel(entry) {
  if (!entry) return "";
  return entry.total > 1
    ? `${entry.cueName} (#${entry.number})`
    : entry.cueName;
}

function formatMatchText(shared, currentTotal, exact) {
  if (exact) return "Exact";
  return `${shared}/${currentTotal}`;
}

export function renderVariationPanel({
  choices,
  segment,
  cueId,
  resolve,
  nodes,
  media,
  records,
  drafts,
  paneOpen,
  paneTab,
  sharedCount = 0,
  history = null,
  onOpenPane,
  onSelect,
}) {
  if (!segment) return null;

  const items = describeVariations(choices, {
    resolve,
    nodes,
    media,
    cueId,
    records,
    drafts,
  });
  const current = items.find((item) => item.id === segment.id) || items[0];
  const wrap = el("div", "", "var-panel");
  const bar = el("div", "", "var-bar");

  if (history && (history.canBack || history.canForward)) {
    const nav = el("div", "", "var-history");
    const backBtn = button("←", history.onBack, "icon-btn");
    backBtn.disabled = !history.canBack;
    backBtn.title = history.previous
      ? `Back to ${formatHistoryLabel(history.previous)} (Alt+←)`
      : "Back (Alt+←)";
    backBtn.setAttribute("aria-label", "Previous cue in history");

    const fwdBtn = button("→", history.onForward, "icon-btn");
    fwdBtn.disabled = !history.canForward;
    fwdBtn.title = history.next
      ? `Forward to ${formatHistoryLabel(history.next)} (Alt+→)`
      : "Forward (Alt+→)";
    fwdBtn.setAttribute("aria-label", "Next cue in history");

    nav.append(backBtn, fwdBtn);
    bar.append(nav, el("span", "", "bar-sep"));
  }

  const cueTabOpen = paneOpen && paneTab === "cue";
  const sharedTabOpen = paneOpen && paneTab === "shared";

  if (choices.length > 1) {
    const prevBtn = button(
      "◀",
      () => onSelect(adjacentVariation(choices, segment.id, -1)),
      "icon-btn",
    );
    prevBtn.title = "Previous version ([)";
    prevBtn.setAttribute("aria-label", "Previous version");

    const nextBtn = button(
      "▶",
      () => onSelect(adjacentVariation(choices, segment.id, 1)),
      "icon-btn",
    );
    nextBtn.title = "Next version (])";
    nextBtn.setAttribute("aria-label", "Next version");

    bar.append(prevBtn);

    if (choices.length <= INLINE_PILL_LIMIT) {
      const pills = el("div", "", "var-pills");
      for (const item of items) {
        const isCurrent = item.id === segment.id;
        const pill = button(
          String(item.number),
          () => onSelect(item.id),
          "var-pill" +
            (isCurrent ? " active" : "") +
            (item.savedCount || item.hasDraft ? " has-mix" : ""),
        );
        pill.title =
          `Version #${item.number} · ${formatSummary(item)}` +
          (item.shortBank ? ` · ${item.shortBank}` : "");
        pills.append(pill);
      }
      bar.append(pills, nextBtn);
    } else {
      const trigger = button(
        "",
        () => onOpenPane("cue"),
        "var-trigger" + (cueTabOpen ? " active-chip" : ""),
      );
      trigger.setAttribute("aria-expanded", String(cueTabOpen));
      trigger.title = `Browse all ${choices.length} versions in this cue`;
      trigger.append(
        el("span", `#${current.number} / ${choices.length}`, "var-trigger-num"),
        el("span", "· " + formatSummary(current), "var-trigger-meta"),
        el("span", cueTabOpen ? "◂" : "▸", "var-trigger-caret"),
      );
      bar.append(trigger, nextBtn);
    }

    const shuffleBtn = button(
      "Shuffle",
      () => onSelect(randomVariation(choices, segment.id)),
      "ghost-btn",
    );
    shuffleBtn.title = "Jump to a random version";
    bar.append(shuffleBtn);

    if (choices.length <= INLINE_PILL_LIMIT) {
      bar.append(el("span", formatSummary(current), "var-inline-meta"));
    }
  } else {
    bar.append(
      el("span", "1 version · " + formatSummary(current), "var-inline-meta"),
    );
  }

  const actions = el("div", "", "var-bar-actions");

  if (choices.length > 1 && choices.length <= INLINE_PILL_LIMIT) {
    const listBtn = button(
      "",
      () => onOpenPane("cue"),
      "ghost-btn var-pane-btn" + (cueTabOpen ? " active-chip" : ""),
    );
    listBtn.setAttribute("aria-expanded", String(cueTabOpen));
    listBtn.title = `Inspect all ${choices.length} versions in this cue`;
    listBtn.append(
      el("span", "Versions"),
      el("span", String(choices.length), "var-btn-count"),
    );
    actions.append(listBtn);
  }

  const sharedBtn = button(
    "",
    () => onOpenPane("shared"),
    "ghost-btn var-pane-btn" + (sharedTabOpen ? " active-chip" : ""),
  );
  sharedBtn.setAttribute("aria-expanded", String(sharedTabOpen));
  sharedBtn.disabled = sharedCount === 0 && !sharedTabOpen;
  sharedBtn.title = sharedCount
    ? `Show ${sharedCount} other cue${sharedCount === 1 ? "" : "s"} sharing audio with this version`
    : "No other cues share audio with this version";
  sharedBtn.append(
    el("span", "Shared"),
    el("span", String(sharedCount), "var-btn-count"),
  );
  actions.append(sharedBtn);

  bar.append(actions);
  wrap.append(bar);
  return wrap;
}

export function renderVersionsPane(pane, {
  choices,
  segment,
  cueId,
  resolve,
  nodes,
  media,
  records,
  drafts,
  tab,
  shared,
  sharedQuery,
  expandedShared,
  history,
  filter,
  onSelectTab,
  onClose,
  onSelect,
  onOpenCue,
  onSharedQuery,
}) {
  const frag = document.createDocumentFragment();
  if (!segment) return pane.replaceChildren();
  // The list keeps its place across re-renders of the same cue and tab only.
  const scrollKey = JSON.stringify([cueId, tab]);
  const scrollTop =
    pane.scrollKey === scrollKey ? (pane.querySelector(".vp-list")?.scrollTop ?? 0) : 0;
  pane.scrollKey = scrollKey;

  const items = describeVariations(choices, {
    resolve,
    nodes,
    media,
    cueId,
    records,
    drafts,
  });
  const current = items.find((item) => item.id === segment.id) || items[0];

  // ── Pane header with tab switcher & close button ──
  const head = el("div", "", "vp-head");
  const tabs = el("div", "", "seg-group vp-tabs");
  tabs.setAttribute("role", "tablist");
  for (const [id, label, count] of [
    ["cue", "This cue", items.length],
    ["shared", "Other cues", shared.length],
  ]) {
    const active = tab === id;
    const b = button("", () => onSelectTab(id), "seg-btn" + (active ? " on" : ""));
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(active));
    b.append(el("span", label), el("span", String(count), "vp-tab-count"));
    tabs.append(b);
  }
  const closeBtn = button("▸", onClose, "icon-btn vp-close");
  closeBtn.title = "Collapse Versions panel (Esc)";
  closeBtn.setAttribute("aria-label", "Collapse Versions panel");
  head.append(tabs, closeBtn);
  frag.append(head);

  // ── Contextual Back / Forward strip when navigating between cues ──
  if (history && (history.canBack || history.canForward)) {
    const backBar = el("div", "", "vp-back-bar");
    if (history.previous) {
      const backBtn = button("", history.onBack, "vp-back-btn");
      backBtn.title = `Back to ${formatHistoryLabel(history.previous)} (Alt+←)`;
      backBtn.append(
        el("span", "←", "vp-back-arrow"),
        el("span", formatHistoryLabel(history.previous), "vp-back-label"),
      );
      backBar.append(backBtn);
    } else {
      backBar.append(el("span", "History", "vp-back-placeholder"));
    }
    if (history.canForward) {
      const fwdBtn = button("→", history.onForward, "icon-btn vp-fwd-btn");
      fwdBtn.title = `Forward to ${formatHistoryLabel(history.next)} (Alt+→)`;
      fwdBtn.setAttribute("aria-label", "Forward cue in history");
      backBar.append(fwdBtn);
    }
    frag.append(backBar);
  }

  if (tab === "shared") {
    frag.append(
      buildSharedTab({
        current,
        totalInCue: items.length,
        shared,
        sharedQuery,
        expandedShared,
        onOpenCue,
        onSharedQuery,
      }),
    );
  } else {
    const key = JSON.stringify([cueId, items]);
    const body = pane.querySelector(".vp-body");
    if (body?.cueKey === key && body.filterKey === JSON.stringify(filter)) {
      for (const child of [...pane.children]) {
        if (child !== body) child.remove();
      }
      pane.prepend(frag);
      body.selectVersion(segment.id);
      body.querySelector(".vp-list").scrollTop = scrollTop;
      return;
    }
    const next = buildCueTab({ items, currentId: segment.id, filter, onSelect });
    next.cueKey = key;
    frag.append(next);
  }

  const controls = ".shared-item, .shared-group-head, .shared-ver-row";
  const visibleControls = () => [...pane.querySelectorAll(controls)].filter(e => e.checkVisibility());
  const index = pane.contains(document.activeElement) ? visibleControls().indexOf(document.activeElement) : -1;
  pane.replaceChildren(frag);
  pane.querySelector(".vp-list").scrollTop = scrollTop;
  if (index >= 0) {
    const next = visibleControls();
    next[Math.min(index, next.length - 1)]?.focus({ preventScroll: true });
  }
}

function hasActiveFilter(filter) {
  return Boolean(
    filter.query ||
      filter.bank ||
      filter.layers ||
      filter.length ||
      filter.onlySaved ||
      (filter.sort && filter.sort !== "index"),
  );
}

function buildCueTab({ items, currentId, filter, onSelect }) {
  const wrap = el("div", "", "vp-body");
  const listWrap = el("div", "", "vp-list var-list");

  const banks = [...new Set(items.map((i) => i.bank).filter(Boolean))].sort();
  const singleBank =
    banks.length === 1 ? items.find((i) => i.shortBank)?.shortBank || "" : "";
  const anySaved = items.some((i) => i.savedCount || i.hasDraft);
  const anyTakes = items.some((i) => i.altTakeLayers > 0);
  const anyBpm = items.some((i) => i.bpm > 0);
  const showFilters =
    items.length > FILTER_THRESHOLD || hasActiveFilter(filter);

  const countEl = el("span", "", "vp-count");
  const jumpActiveBtn = button(
    "",
    () => {
      listWrap
        .querySelector(".var-row:has(:checked)")
        ?.scrollIntoView({ block: "center" });
    },
    "tiny-btn",
  );
  jumpActiveBtn.title = "Scroll to active version";

  let clearBtn = null;
  let search = null;
  let bankSelect = null;
  let layersSelect = null;
  let lengthSelect = null;
  let sortSelect = null;
  let savedToggle = null;

  if (showFilters) {
    const controls = el("div", "", "vp-controls");
    const searchRow = el("div", "", "vp-search-row");

    search = el("input", "", "var-search");
    search.type = "search";
    search.placeholder = "Jump # or filter marker, bank…";
    search.value = filter.query || "";
    search.setAttribute("aria-label", "Filter versions");

    clearBtn = button(
      "Reset",
      () => {
        filter.query = "";
        filter.bank = "";
        filter.layers = "";
        filter.length = "";
        filter.sort = "index";
        filter.onlySaved = false;
        search.value = "";
        if (bankSelect) bankSelect.value = "";
        layersSelect.value = "";
        lengthSelect.value = "";
        sortSelect.value = "index";
        savedToggle?.classList.remove("active-chip");
        renderRows();
        search.focus();
      },
      "tiny-btn",
    );
    clearBtn.title = "Clear active filters";

    searchRow.append(search, clearBtn);

    const filterRow = el("div", "", "vp-filter-row");

    if (banks.length > 1) {
      bankSelect = el("select", "", "var-filter");
      bankSelect.setAttribute("aria-label", "Filter by soundbank");
      bankSelect.add(new Option("All banks (" + banks.length + ")", ""));
      for (const b of banks) {
        const short = b
          .replace(/^(?:MUS|ENVP_Music|ENVA_Music|MXGS)_/i, "")
          .replaceAll("_", " ");
        bankSelect.add(new Option(short || b, b));
      }
      bankSelect.value = filter.bank || "";
      filterRow.append(bankSelect);
    }

    layersSelect = el("select", "", "var-filter");
    layersSelect.setAttribute("aria-label", "Filter by layer count");
    layersSelect.add(new Option("All layers", ""));
    layersSelect.add(new Option("Multi (2+)", "multi"));
    layersSelect.add(new Option("Single", "single"));
    if (anyTakes) layersSelect.add(new Option("Alt takes", "takes"));
    layersSelect.value = filter.layers || "";

    lengthSelect = el("select", "", "var-filter");
    lengthSelect.setAttribute("aria-label", "Filter by duration");
    lengthSelect.add(new Option("Any length", ""));
    lengthSelect.add(new Option("< 0:30", "short"));
    lengthSelect.add(new Option("0:30 – 2:00", "medium"));
    lengthSelect.add(new Option("> 2:00", "long"));
    lengthSelect.value = filter.length || "";

    sortSelect = el("select", "", "var-filter");
    sortSelect.setAttribute("aria-label", "Sort versions");
    sortSelect.add(new Option("Order #", "index"));
    sortSelect.add(new Option("Longest", "duration-desc"));
    sortSelect.add(new Option("Shortest", "duration-asc"));
    sortSelect.add(new Option("Most layers", "layers-desc"));
    if (anyBpm) sortSelect.add(new Option("Tempo", "bpm-desc"));
    sortSelect.value = filter.sort || "index";

    filterRow.append(layersSelect, lengthSelect, sortSelect);

    if (anySaved) {
      savedToggle = button(
        "★ Mixed",
        () => {
          filter.onlySaved = !filter.onlySaved;
          savedToggle.classList.toggle("active-chip", filter.onlySaved);
          renderRows();
        },
        "tiny-btn" + (filter.onlySaved ? " active-chip" : ""),
      );
      savedToggle.title = "Show only versions with saved mixes or draft edits";
      filterRow.append(savedToggle);
    }

    controls.append(searchRow, filterRow);
    wrap.append(controls);
  }

  const metaStrip = el("div", "", "vp-meta-strip");
  metaStrip.append(countEl);
  if (singleBank) metaStrip.append(el("span", singleBank, "vp-bank-tag"));
  if (items.length > FILTER_THRESHOLD) metaStrip.append(jumpActiveBtn);
  wrap.append(metaStrip, listWrap);

  let latestMatched = items;

  function updateLocate() {
    const activeItem = latestMatched.find((x) => x.id === currentId);
    jumpActiveBtn.hidden = !activeItem;
    if (activeItem) jumpActiveBtn.textContent = "Locate #" + activeItem.number;
  }

  wrap.selectVersion = (id) => {
    currentId = id;
    const radio = listWrap.querySelector(`input[value="${CSS.escape(String(id))}"]`);
    if (radio) radio.checked = true;
    else {
      const previous = listWrap.querySelector(":checked");
      if (previous) previous.checked = false;
    }
    updateLocate();
  };

  function renderRows() {
    const matched = filterVariations(items, filter);
    latestMatched = matched;
    wrap.filterKey = JSON.stringify(filter);
    updateLocate();
    if (clearBtn) clearBtn.hidden = !hasActiveFilter(filter);

    countEl.textContent =
      matched.length === items.length
        ? `${items.length} version${items.length === 1 ? "" : "s"}`
        : `${matched.length} of ${items.length}`;

    const frag = document.createDocumentFragment();
    for (const item of matched) {
      const row = el("label", "", "var-row");
      const radio = el("input");
      radio.type = "radio";
      radio.name = "cue-version";
      radio.value = item.id;
      radio.checked = item.id === currentId;
      radio.onchange = () => onSelect(item.id);
      row.append(radio);
      row.title =
        `Version #${item.number} · ${formatSummary(item)}` +
        (item.shortBank ? ` · ${item.shortBank}` : "") +
        (item.markers.length ? ` · ${item.markers.join(", ")}` : "");

      const main = el("div", "", "vr-main");
      main.append(
        el("span", "#" + item.number, "vr-num"),
        el("span", clock(item.durationMs / 1000), "vr-dur"),
        el(
          "span",
          item.layers + "L" + (item.altTakeLayers ? "+" : ""),
          "vr-layers",
        ),
      );
      if (anyBpm) {
        main.append(el("span", item.bpm ? item.bpm + " BPM" : "", "vr-bpm"));
      }
      if (item.savedCount || item.hasDraft) {
        const badge = el(
          "span",
          item.savedCount ? "★" + item.savedCount : "•",
          "vr-saved",
        );
        badge.title = item.savedCount
          ? `${item.savedCount} saved mix(es)`
          : "Unsaved mix draft";
        main.append(badge);
      }
      row.append(main);

      const note = item.markers.length
        ? item.markers.join(", ")
        : banks.length > 1
          ? item.shortBank || item.id
          : "";
      if (note) row.append(el("div", note, "vr-meta"));

      frag.append(row);
    }

    if (!matched.length) {
      frag.append(el("div", "No matching versions.", "var-empty"));
    }

    listWrap.replaceChildren(frag);
  }

  if (search) {
    search.oninput = () => {
      filter.query = search.value;
      renderRows();
    };
    search.onkeydown = (e) => {
      if (e.key === "Enter") {
        const trimmed = search.value.trim();
        const numMatch = /^#?(\d+)$/.exec(trimmed);
        if (numMatch) {
          const n = parseInt(numMatch[1], 10);
          const direct = items.find((item) => item.number === n);
          if (direct) {
            e.preventDefault();
            onSelect(direct.id);
            return;
          }
        }
        if (latestMatched.length) {
          e.preventDefault();
          onSelect(latestMatched[0].id);
        }
      } else if (e.key === "Escape" && search.value) {
        e.stopPropagation();
        filter.query = "";
        search.value = "";
        renderRows();
      }
    };
  }
  if (bankSelect) {
    bankSelect.onchange = () => {
      filter.bank = bankSelect.value;
      renderRows();
    };
  }
  if (layersSelect) {
    layersSelect.onchange = () => {
      filter.layers = layersSelect.value;
      renderRows();
    };
  }
  if (lengthSelect) {
    lengthSelect.onchange = () => {
      filter.length = lengthSelect.value;
      renderRows();
    };
  }
  if (sortSelect) {
    sortSelect.onchange = () => {
      filter.sort = sortSelect.value;
      renderRows();
    };
  }

  renderRows();
  return wrap;
}

function buildSharedTab({
  current,
  totalInCue,
  shared,
  sharedQuery,
  expandedShared,
  onOpenCue,
  onSharedQuery,
}) {
  const wrap = el("div", "", "vp-body");
  const listWrap = el("div", "", "vp-list shared-list");
  const countEl = el("span", "", "vp-count");

  let query = sharedQuery || "";
  let clearBtn = null;
  let search = null;

  if (shared.length > SHARED_FILTER_THRESHOLD || query) {
    const controls = el("div", "", "vp-controls");
    const searchRow = el("div", "", "vp-search-row");
    search = el("input", "", "shared-search");
    search.type = "search";
    search.placeholder = "Filter other cues…";
    search.value = query;
    search.setAttribute("aria-label", "Filter shared cues");

    clearBtn = button(
      "Reset",
      () => {
        query = "";
        search.value = "";
        onSharedQuery("");
        renderGroups();
        search.focus();
      },
      "tiny-btn",
    );
    clearBtn.title = "Clear cue filter";
    searchRow.append(search, clearBtn);
    controls.append(searchRow);
    wrap.append(controls);
  }

  const metaStrip = el("div", "", "vp-meta-strip");
  metaStrip.append(countEl);
  if (totalInCue > 1 && current) {
    metaStrip.append(el("span", `for #${current.number}`, "vp-bank-tag"));
  }
  wrap.append(metaStrip, listWrap);

  function renderGroups() {
    const matched = filterSharedCues(shared, query);
    if (clearBtn) clearBtn.hidden = !query.trim();
    countEl.textContent =
      matched.length === shared.length
        ? `${shared.length} cue${shared.length === 1 ? "" : "s"}`
        : `${matched.length} of ${shared.length}`;

    const frag = document.createDocumentFragment();
    for (const group of matched) {
      const { cue, versions, shared: maxShared, currentTotal, exact } = group;
      if (versions.length === 1) {
        const v = versions[0];
        const item = button(
          "",
          () => onOpenCue(cue, v.id),
          "shared-item",
        );
        item.title = `${cue.name}` +
          (cue.choices.length > 1 ? ` · Version #${v.number}` : "") +
          ` · ${v.shared} of ${currentTotal} stems shared`;

        const top = el("div", "", "shared-item-head");
        top.append(
          el("span", cue.name, "shared-name"),
          el(
            "span",
            formatMatchText(v.shared, currentTotal, v.exact),
            "shared-match" + (v.exact ? " exact" : ""),
          ),
        );

        const subParts = [];
        if (cue.choices.length > 1) subParts.push(`#${v.number} / ${cue.choices.length}`);
        if (v.durationMs) subParts.push(clock(v.durationMs / 1000));
        if (v.layers) subParts.push(`${v.layers}L`);
        if (v.bpm) subParts.push(`${v.bpm} BPM`);
        item.append(top);
        if (subParts.length) item.append(el("div", subParts.join(" · "), "shared-sub"));
        frag.append(item);
        continue;
      }

      const details = el("details", "", "shared-group");
      if (expandedShared?.has(cue.id)) details.open = true;
      details.ontoggle = () => {
        if (!expandedShared) return;
        if (details.open) expandedShared.add(cue.id);
        else expandedShared.delete(cue.id);
      };

      const summary = el("summary", "", "shared-group-head");
      summary.title = `${cue.name} · ${versions.length} matching versions`;
      summary.append(
        el("span", "▸", "shared-caret"),
        el("span", cue.name, "shared-name"),
        el("span", `${versions.length}v`, "badge"),
        el(
          "span",
          formatMatchText(maxShared, currentTotal, exact),
          "shared-match" + (exact ? " exact" : ""),
        ),
      );
      details.append(summary);

      const list = el("div", "", "shared-versions");
      for (const v of versions) {
        const row = button("", () => onOpenCue(cue, v.id), "shared-ver-row");
        row.title =
          `${cue.name} · Version #${v.number} · ${v.shared} of ${currentTotal} stems shared`;
        row.append(
          el("span", "#" + v.number, "vr-num"),
          el("span", clock(v.durationMs / 1000), "vr-dur"),
          el("span", v.layers + "L", "vr-layers"),
          el(
            "span",
            formatMatchText(v.shared, currentTotal, v.exact),
            "shared-match" + (v.exact ? " exact" : ""),
          ),
        );
        list.append(row);
      }
      details.append(list);
      frag.append(details);
    }

    if (!shared.length) {
      frag.append(
        el(
          "div",
          "No other cues share audio with this version.",
          "var-empty",
        ),
      );
    } else if (!matched.length) {
      frag.append(el("div", "No matching cues.", "var-empty"));
    }

    listWrap.replaceChildren(frag);
  }

  if (search) {
    search.oninput = () => {
      query = search.value;
      onSharedQuery(query);
      renderGroups();
    };
    search.onkeydown = (e) => {
      if (e.key === "Escape" && search.value) {
        e.stopPropagation();
        query = "";
        search.value = "";
        onSharedQuery("");
        renderGroups();
      }
    };
  }

  renderGroups();
  return wrap;
}

export function renderMixBar({
  selected,
  segment,
  choices,
  draft,
  records,
  cues,
  loadedId,
  unlinkedOpen,
  onToggleUnlinked,
  onMode,
  onReset,
  onSaveNew,
  onUpdateLoaded,
  onLoadRecord,
  onRenameRecord,
  onDeleteRecord,
}) {
  const bar = el("div", "", "mix-bar");

  const cueSaved = records.filter((r) => r.cue === selected.id);
  const unlinked = records.filter((r) => !cues.some((q) => q.id === r.cue));
  const activeRecord =
    cueSaved.find((r) => r.id === loadedId) ||
    unlinked.find((r) => r.id === loadedId) ||
    null;
  const dirty = isMixDirty(draft, activeRecord);

  // Mode segmented toggle: Original | Custom
  const modeGroup = el("div", "", "seg-group");
  for (const [label, mode] of [
    ["Original", false],
    ["Custom" + (dirty ? " •" : ""), true],
  ]) {
    const b = button(label, () => onMode(mode), "seg-btn");
    b.dataset.mode = mode ? "custom" : "original";
    const on = mode === draft.custom;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on);
    modeGroup.append(b);
  }
  bar.append(modeGroup);

  if (draft.custom) {
    const resetBtn = button("Reset", onReset, "ghost-btn");
    resetBtn.title = "Discard custom mix changes and restore Original";
    bar.append(resetBtn);
  }

  bar.append(el("span", "", "bar-sep"));

  // Saved preset chips for this cue
  const presets = el("div", "", "preset-strip");
  for (const rec of cueSaved) {
    const isActive = rec.id === loadedId;
    const chip = el("div", "", "preset-chip" + (isActive ? " active" : ""));
    const varIdx = choices.indexOf(rec.base);
    const label =
      rec.name +
      (choices.length > 1 && varIdx >= 0 && rec.base !== segment?.id
        ? ` (#${varIdx + 1})`
        : "");
    const loadBtn = button(label, () => onLoadRecord(rec), "preset-load");
    loadBtn.title =
      rec.name +
      (varIdx >= 0 ? ` · Version #${varIdx + 1}` : " · Missing version");
    chip.append(loadBtn);

    if (isActive) {
      if (dirty) {
        const upd = button(
          "Update",
          () => onUpdateLoaded(rec),
          "preset-act primary",
        );
        upd.title = "Overwrite saved mix with current settings";
        chip.append(upd);
      }
      const ren = button("✎", () => onRenameRecord(rec), "preset-act");
      ren.title = "Rename mix";
      ren.setAttribute("aria-label", "Rename " + rec.name);
      chip.append(ren, deleteMixButton(rec, onDeleteRecord));
    }
    presets.append(chip);
  }

  const saveBtn = button(
    activeRecord ? "+ Save as…" : "+ Save mix",
    onSaveNew,
    "ghost-btn",
  );
  saveBtn.title = "Save current mix as a named preset";
  presets.append(saveBtn);

  if (unlinked.length) {
    const warn = button(
      `⚠ ${unlinked.length} unlinked`,
      () => onToggleUnlinked(!unlinkedOpen),
      "ghost-btn warn-chip" + (unlinkedOpen ? " active-chip" : ""),
    );
    warn.title = "Saved mixes whose original cue is missing from this build";
    presets.append(warn);
  }

  bar.append(presets);

  const container = el("div", "", "mix-section");
  container.append(bar);

  if (unlinked.length && unlinkedOpen) {
    const tray = el("div", "", "unlinked-tray");
    tray.append(el("span", "Unlinked mixes:", "tray-label"));
    for (const rec of unlinked) {
      const chip = el(
        "div",
        "",
        "preset-chip warn" + (rec.id === loadedId ? " active" : ""),
      );
      chip.append(
        button(
          `${rec.name} (${rec.cueName || rec.cue})`,
          () => onLoadRecord(rec),
          "preset-load",
        ),
        deleteMixButton(rec, onDeleteRecord),
      );
      tray.append(chip);
    }
    container.append(tray);
  }

  return container;
}

// Saved mixes are deleted for good, so the ✕ asks for a second click.
function deleteMixButton(rec, onDeleteRecord) {
  let armed = false;
  let timer = null;
  const del = button(
    "✕",
    async () => {
      if (!armed) {
        armed = true;
        del.textContent = "Sure?";
        del.classList.add("danger");
        timer = setTimeout(() => {
          armed = false;
          del.textContent = "✕";
          del.classList.remove("danger");
        }, 3000);
        return;
      }
      clearTimeout(timer);
      await onDeleteRecord(rec);
    },
    "preset-act",
  );
  del.title = "Delete mix (click twice)";
  del.setAttribute("aria-label", "Delete " + rec.name);
  return del;
}

export function renderRepairBanner({
  segment,
  draft,
  media,
  repair,
  onRebase,
  onReassign,
  onTake,
}) {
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
        track.id in draft.takes && !subs.includes(draft.takes[track.id]),
    );

  if (!repair && !missingLayers.length && !missingTakes.length) return null;

  const banner = el("div", "", "repair-banner");
  if (repair) {
    banner.append(
      el(
        "span",
        `Saved mix "${repair.name}" references unavailable segment ${repair.base}.`,
      ),
      button("Rebase onto current segment", () => onRebase(repair), "tiny-btn primary"),
    );
  }
  for (const id of missingLayers) {
    banner.append(
      select(
        "Missing layer " + id,
        [
          ["", "Assign to layer…"],
          ...segment.tracks.map((t, i) => [t.id, "Layer " + (i + 1)]),
        ],
        "",
        (dest) => {
          if (dest) onReassign(id, dest);
        },
      ),
    );
  }
  for (const { track, index } of missingTakes) {
    banner.append(
      button(
        `Reset missing take on L${index + 1}`,
        () => onTake(track.id),
        "tiny-btn",
      ),
    );
  }
  return banner;
}

export function openSaveVariation({
  title = "Save mix",
  initialName,
  initialId,
  isCurrent,
  lookup,
  save,
}) {
  const dialog = $("#save-mix"),
    heading = $("#save-heading"),
    input = dialog.querySelector("input"),
    submit = dialog.querySelector('button[type="submit"]');
  if (heading) heading.textContent = title;
  input.value = initialName;
  input.setCustomValidity("");
  if (submit) submit.disabled = false;
  let saving = false;
  dialog.showModal();
  input.focus();
  input.select();
  dialog.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    const name = input.value.trim();
    if (!name) {
      input.setCustomValidity("Enter a mix name.");
      input.reportValidity();
      input.oninput = () => input.setCustomValidity("");
      return;
    }
    if (!isCurrent()) {
      dialog.close();
      return;
    }
    const existing = lookup(name);
    if (existing && existing.id !== initialId) {
      input.setCustomValidity(
        "A mix with this name already exists on this cue.",
      );
      input.reportValidity();
      input.oninput = () => input.setCustomValidity("");
      return;
    }
    saving = true;
    if (submit) submit.disabled = true;
    try {
      await save(name, existing);
      dialog.close();
    } catch (err) {
      status(err.message);
      dialog.close();
    } finally {
      saving = false;
      if (submit) submit.disabled = false;
    }
  };
}
