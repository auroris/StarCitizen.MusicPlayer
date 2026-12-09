import type { VersionsTab } from "../../state/versions-pane-state.ts";
import type { ChoiceId, LibraryCue } from "../../catalog/library.ts";
import type { Variation, VariationFilter } from "../../catalog/variation-state.ts";
import type { VariationBarOptions } from "./variation-model.ts";
import type { SharedGroup } from "../../catalog/other-cues.ts";
import { tabList } from "../primitives/choices.ts";
import {
  filterVariations,
  adjacentVariation,
  emptyVariationFilter,
} from "../../catalog/variation-state.ts";
import { filterSharedCues } from "../../catalog/other-cues.ts";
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
} from "./variation-model.ts";
import { el, button, clock } from "../primitives/ui.ts";

type Select = (id: ChoiceId) => void;
interface PanelOptions extends Omit<VariationBarOptions, "segment" | "current"> {
  segment: { id: ChoiceId } | null;
  onOpenPane(tab: VersionsTab): void;
  onSelect: Select;
}
interface PaneOptions {
  segment: { id: ChoiceId } | null; cueId: ChoiceId; items: Variation[]; tab: VersionsTab;
  shared: SharedGroup[]; sharedQuery: string; expandedShared?: Set<ChoiceId>; filter: VariationFilter;
  onSelectTab(tab: VersionsTab): void; onClose(): void; onSelect: Select;
  onOpenCue(cue: LibraryCue, id: ChoiceId): void; onSharedQuery(query: string): void;
}
type SharedTab = Pick<PaneOptions, "shared" | "sharedQuery" | "expandedShared" | "onOpenCue" | "onSharedQuery"> & { current: Variation | undefined; totalInCue: number };
interface CueBody extends HTMLDivElement {
  cueId?: ChoiceId; cueItems?: Variation[]; cueKey?: string; filterKey: string; selectVersion(id: ChoiceId): void;
}

export {
  hasActiveFilter,
  cueTabFacets,
  variationRowModel,
  jumpTarget,
  variationBarModel,
};

export function renderVariationPanel({
  choices,
  segment,
  items,
  paneOpen,
  paneTab,
  sharedCount = 0,
  history = null,
  onOpenPane,
  onSelect,
}: PanelOptions) {
  if (!segment) return null;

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

  if (model.history && history) {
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
      () => onSelect(adjacentVariation(choices, segment.id, -1)!),
      "icon-btn",
    );
    prevBtn.title = "Previous version ([)";
    prevBtn.setAttribute("aria-label", "Previous version");

    const nextBtn = button(
      "▶",
      () => onSelect(adjacentVariation(choices, segment.id, 1)!),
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
    } else if (model.trigger) {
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

export function renderVersionsPane(pane: HTMLElement & { scrollKey?: string }, {
  segment,
  cueId,
  items,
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
}: PaneOptions) {
  const frag = document.createDocumentFragment();
  if (!segment) return pane.replaceChildren();
  // The list keeps its place across re-renders of the same cue and tab only.
  const scrollKey = JSON.stringify([cueId, tab]);
  const scrollTop =
    pane.scrollKey === scrollKey ? (pane.querySelector(".vp-list")?.scrollTop ?? 0) : 0;
  pane.scrollKey = scrollKey;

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
    // The same items object (the app reuses it while the cue stands) needs no
    // comparison; another one is compared by content, which for a cue of
    // hundreds of versions is the costly part.
    const body = pane.querySelector<CueBody>(".vp-body");
    const sameCue = body && body.cueId === cueId &&
      (body.cueItems === items || cueKey(body) === JSON.stringify([cueId, items]));
    if (sameCue && body.filterKey === JSON.stringify(filter)) {
      body.cueItems = items;
      for (const child of [...pane.children]) {
        if (child !== body) child.remove();
      }
      pane.prepend(frag);
      body.selectVersion(segment.id);
      body.querySelector(".vp-list")!.scrollTop = scrollTop;
      return;
    }
    const next = buildCueTab({ items, currentId: segment.id, filter, onSelect });
    next.cueId = cueId;
    next.cueItems = items;
    frag.append(next);
  }

  const controls = ".shared-item, .shared-group-head, .shared-ver-row";
  const visibleControls = () => [...pane.querySelectorAll<HTMLElement>(controls)].filter(e => e.checkVisibility());
  const index = document.activeElement && pane.contains(document.activeElement) ? visibleControls().findIndex(e => e === document.activeElement) : -1;
  pane.replaceChildren(frag);
  pane.querySelector(".vp-list")!.scrollTop = scrollTop;
  if (index >= 0) {
    const next = visibleControls();
    next[Math.min(index, next.length - 1)]?.focus({ preventScroll: true });
  }
}

// What a "This cue" body shows, by content; worked out once per body.
const cueKey = (body: CueBody) => (body.cueKey ??= JSON.stringify([body.cueId, body.cueItems]));

function buildCueTab({ items, currentId, filter, onSelect }: Pick<PaneOptions, "items" | "filter" | "onSelect"> & { currentId: ChoiceId }) {
  const wrap = el("div", "", "vp-body") as CueBody;
  const listWrap = el("div", "", "vp-list var-list");

  const facets = cueTabFacets(items, filter);
  const { banks, singleBank, anyBpm, showFilters } = facets;
  const options = (node: HTMLSelectElement, list: string[][]) => {
    for (const [label, value] of list) node.add(new Option(label, value));
  };

  const countEl = el("span", "", "vp-count");
  let clearBtn: HTMLButtonElement | null = null;

  if (showFilters) {
    const controls = el("div", "", "vp-controls");
    const searchRow = el("div", "", "vp-search-row");

    const search = el("input", "", "var-search");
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
        renderRows();
        search.focus();
      },
      "tiny-btn",
    );
    clearBtn.title = "Clear active filters";

    searchRow.append(search, clearBtn);

    const filterRow = el("div", "", "vp-filter-row");

    const bankSelect = facets.bankOptions ? el("select", "", "var-filter") : null;
    if (bankSelect && facets.bankOptions) {
      bankSelect.setAttribute("aria-label", "Filter by soundbank");
      options(bankSelect, facets.bankOptions);
      bankSelect.value = filter.bank || "";
      bankSelect.onchange = () => {
        filter.bank = bankSelect.value;
        renderRows();
      };
      filterRow.append(bankSelect);
    }

    const layersSelect = el("select", "", "var-filter");
    layersSelect.setAttribute("aria-label", "Filter by layer count");
    options(layersSelect, facets.layerOptions);
    layersSelect.value = filter.layers || "";

    const lengthSelect = el("select", "", "var-filter");
    lengthSelect.setAttribute("aria-label", "Filter by duration");
    options(lengthSelect, facets.lengthOptions);
    lengthSelect.value = filter.length || "";

    const sortSelect = el("select", "", "var-filter");
    sortSelect.setAttribute("aria-label", "Sort versions");
    options(sortSelect, facets.sortOptions);
    sortSelect.value = filter.sort || "index";

    filterRow.append(layersSelect, lengthSelect, sortSelect);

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
    layersSelect.onchange = () => {
      filter.layers = layersSelect.value;
      renderRows();
    };
    lengthSelect.onchange = () => {
      filter.length = lengthSelect.value;
      renderRows();
    };
    sortSelect.onchange = () => {
      filter.sort = sortSelect.value;
      renderRows();
    };
    controls.append(searchRow, filterRow);
    wrap.append(controls);
  }

  const metaStrip = el("div", "", "vp-meta-strip");
  metaStrip.append(countEl);
  if (singleBank) metaStrip.append(el("span", singleBank, "vp-bank-tag"));
  wrap.append(metaStrip, listWrap);

  let latestMatched = items;

  wrap.selectVersion = (id) => {
    currentId = id;
    const radio = listWrap.querySelector<HTMLInputElement>(`input[value="${CSS.escape(String(id))}"]`);
    if (radio) radio.checked = true;
    else {
      const previous = listWrap.querySelector<HTMLInputElement>(":checked");
      if (previous) previous.checked = false;
    }
  };

  function renderRows() {
    const matched = filterVariations(items, filter);
    latestMatched = matched;
    wrap.filterKey = JSON.stringify(filter);
    if (clearBtn) clearBtn.hidden = !hasActiveFilter(filter);

    countEl.textContent = countLabel(matched.length, items.length, "version");

    const frag = document.createDocumentFragment();
    for (const item of matched) {
      const row = el("label", "", "var-row");
      const radio = el("input");
      radio.type = "radio";
      radio.name = "cue-version";
      radio.value = String(item.id);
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
      row.append(main);

      if (m.note) row.append(el("div", m.note, "vr-meta"));

      frag.append(row);
    }

    if (!matched.length) {
      frag.append(el("div", "No matching versions.", "var-empty"));
    }

    listWrap.replaceChildren(frag);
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
}: SharedTab) {
  const wrap = el("div", "", "vp-body");
  const listWrap = el("div", "", "vp-list shared-list");
  const countEl = el("span", "", "vp-count");

  let query = sharedQuery || "";
  let clearBtn: HTMLButtonElement | null = null;

  if (shared.length > SHARED_FILTER_THRESHOLD || query) {
    const controls = el("div", "", "vp-controls");
    const searchRow = el("div", "", "vp-search-row");
    const search = el("input", "", "shared-search");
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

  renderGroups();
  return wrap;
}
