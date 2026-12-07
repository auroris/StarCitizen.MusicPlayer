import { tabList } from "./ui/choices.js";
import {
  describeVariations,
  filterVariations,
  adjacentVariation,
  randomVariation,
  emptyVariationFilter,
} from "./variation-state.js";
import { filterSharedCues } from "./other-cues.js";
import {
  SHARED_FILTER_THRESHOLD,
  countLabel,
  variationBarModel,
  hasActiveFilter,
  cueTabFacets,
  variationRowModel,
  jumpTarget,
  formatMatchText,
  sharedItemModel,
  sharedVersionTitle,
  mixBarModel,
  missingMixRefs,
  validateMixName,
} from "./variation-model.js";
import { el, button, select, clock, $, status } from "./ui.js";

export {
  hasActiveFilter,
  cueTabFacets,
  variationRowModel,
  jumpTarget,
  variationBarModel,
  mixBarModel,
  missingMixRefs,
  validateMixName,
};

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
  const model = variationBarModel({
    choices,
    items,
    segment,
    current,
    paneOpen,
    paneTab,
    sharedCount,
    history,
  });
  const wrap = el("div", "", "var-panel");
  const bar = el("div", "", "var-bar");

  if (model.history) {
    const nav = el("div", "", "var-history");
    const backBtn = button("←", history.onBack, "icon-btn");
    backBtn.disabled = model.history.backDisabled;
    backBtn.title = model.history.backTitle;
    backBtn.setAttribute("aria-label", "Previous cue in history");

    const fwdBtn = button("→", history.onForward, "icon-btn");
    fwdBtn.disabled = model.history.forwardDisabled;
    fwdBtn.title = model.history.forwardTitle;
    fwdBtn.setAttribute("aria-label", "Next cue in history");

    nav.append(backBtn, fwdBtn);
    bar.append(nav, el("span", "", "bar-sep"));
  }

  const { cueTabOpen, sharedTabOpen } = model;

  if (model.layout !== "single") {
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

    if (model.layout === "pills") {
      const pills = el("div", "", "var-pills");
      for (const p of model.pills) {
        const pill = button(p.label, () => onSelect(p.id), p.className);
        pill.title = p.title;
        pills.append(pill);
      }
      bar.append(pills, nextBtn);
    } else {
      const t = model.trigger;
      const trigger = button("", () => onOpenPane("cue"), t.className);
      trigger.setAttribute("aria-expanded", String(cueTabOpen));
      trigger.title = t.title;
      trigger.append(
        el("span", t.num, "var-trigger-num"),
        el("span", t.meta, "var-trigger-meta"),
        el("span", t.caret, "var-trigger-caret"),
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
  }
  if (model.inlineMeta != null) {
    bar.append(el("span", model.inlineMeta, "var-inline-meta"));
  }

  const actions = el("div", "", "var-bar-actions");

  if (model.listButton) {
    const listBtn = button(
      "",
      () => onOpenPane("cue"),
      model.listButton.className,
    );
    listBtn.setAttribute("aria-expanded", String(cueTabOpen));
    listBtn.title = model.listButton.title;
    listBtn.append(
      el("span", "Versions"),
      el("span", model.listButton.count, "var-btn-count"),
    );
    actions.append(listBtn);
  }

  const sb = model.sharedButton;
  const sharedBtn = button("", () => onOpenPane("shared"), sb.className);
  sharedBtn.setAttribute("aria-expanded", String(sharedTabOpen));
  sharedBtn.disabled = sb.disabled;
  sharedBtn.title = sb.title;
  sharedBtn.append(
    el("span", "Shared"),
    el("span", sb.count, "var-btn-count"),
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
  const tabs = tabList("Versions", [
    ["cue", "This cue", items.length],
    ["shared", "Other cues", shared.length],
  ], tab, onSelectTab, pane);
  tabs.classList.add("vp-tabs");
  const closeBtn = button("▸", onClose, "icon-btn vp-close");
  closeBtn.title = "Collapse Versions panel (Esc)";
  closeBtn.setAttribute("aria-label", "Collapse Versions panel");
  head.append(tabs, closeBtn);
  frag.append(head);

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

function buildCueTab({ items, currentId, filter, onSelect }) {
  const wrap = el("div", "", "vp-body");
  const listWrap = el("div", "", "vp-list var-list");

  const facets = cueTabFacets(items, filter);
  const { banks, singleBank, anySaved, anyBpm, showFilters } = facets;
  const options = (node, list) => {
    for (const [label, value] of list) node.add(new Option(label, value));
  };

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
        Object.assign(filter, emptyVariationFilter());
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

    if (facets.bankOptions) {
      bankSelect = el("select", "", "var-filter");
      bankSelect.setAttribute("aria-label", "Filter by soundbank");
      options(bankSelect, facets.bankOptions);
      bankSelect.value = filter.bank || "";
      filterRow.append(bankSelect);
    }

    layersSelect = el("select", "", "var-filter");
    layersSelect.setAttribute("aria-label", "Filter by layer count");
    options(layersSelect, facets.layerOptions);
    layersSelect.value = filter.layers || "";

    lengthSelect = el("select", "", "var-filter");
    lengthSelect.setAttribute("aria-label", "Filter by duration");
    options(lengthSelect, facets.lengthOptions);
    lengthSelect.value = filter.length || "";

    sortSelect = el("select", "", "var-filter");
    sortSelect.setAttribute("aria-label", "Sort versions");
    options(sortSelect, facets.sortOptions);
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
  if (facets.showLocate) metaStrip.append(jumpActiveBtn);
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

    countEl.textContent = countLabel(matched.length, items.length, "version");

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
      const m = variationRowModel(item, { anyBpm, multiBank: banks.length > 1 });
      row.title = m.title;

      const main = el("div", "", "vr-main");
      main.append(
        el("span", m.num, "vr-num"),
        el("span", m.duration, "vr-dur"),
        el("span", m.layers, "vr-layers"),
      );
      if (m.bpm != null) main.append(el("span", m.bpm, "vr-bpm"));
      if (m.badge) {
        const badge = el("span", m.badge.text, "vr-saved");
        badge.title = m.badge.title;
        main.append(badge);
      }
      row.append(main);

      if (m.note) row.append(el("div", m.note, "vr-meta"));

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
        const target = jumpTarget(search.value, items, latestMatched);
        if (target != null) {
          e.preventDefault();
          onSelect(target);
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
    countEl.textContent = countLabel(matched.length, shared.length, "cue");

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
        const m = sharedItemModel(cue, v, currentTotal);
        item.title = m.title;

        const top = el("div", "", "shared-item-head");
        top.append(
          el("span", cue.name, "shared-name"),
          el("span", m.match, "shared-match" + (v.exact ? " exact" : "")),
        );

        item.append(top);
        if (m.sub) item.append(el("div", m.sub, "shared-sub"));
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
        row.title = sharedVersionTitle(cue, v, currentTotal);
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

  const model = mixBarModel({ selected, segment, choices, draft, records, cues, loadedId });
  const { unlinked, dirty } = model;

  // Mode segmented toggle: Original | Custom
  const modeGroup = el("div", "", "seg-group");
  for (const { label, custom: mode, on } of model.modes) {
    const b = button(label, () => onMode(mode), "seg-btn");
    b.dataset.mode = mode ? "custom" : "original";
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on);
    modeGroup.append(b);
  }
  bar.append(modeGroup);

  if (model.showReset) {
    const resetBtn = button("Reset", onReset, "ghost-btn");
    resetBtn.title = "Discard custom mix changes and restore Original";
    bar.append(resetBtn);
  }

  bar.append(el("span", "", "bar-sep"));

  // Saved preset chips for this cue
  const presets = el("div", "", "preset-strip");
  for (const { rec, active: isActive, label, title, showUpdate } of model.chips) {
    const chip = el("div", "", "preset-chip" + (isActive ? " active" : ""));
    const loadBtn = button(label, () => onLoadRecord(rec), "preset-load");
    loadBtn.title = title;
    chip.append(loadBtn);

    if (isActive) {
      if (showUpdate) {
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
    model.saveLabel,
    onSaveNew,
    "ghost-btn",
  );
  saveBtn.title = "Save current mix as a named preset";
  presets.append(saveBtn);

  if (unlinked.length) {
    const warn = button(
      model.unlinkedLabel,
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
  const { missingLayers, missingTakes } = missingMixRefs(segment, draft, media);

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
    const result = validateMixName(input.value, { isCurrent, lookup, initialId });
    if (result.action === "invalid") {
      input.setCustomValidity(result.message);
      input.reportValidity();
      input.oninput = () => input.setCustomValidity("");
      return;
    }
    if (result.action === "close") {
      dialog.close();
      return;
    }
    const { name, existing } = result;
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
