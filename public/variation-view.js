import { availableTakes, isMixDirty } from "./mix-state.js";
import {
  describeVariations,
  filterVariations,
  adjacentVariation,
  randomVariation,
} from "./variation-state.js";
import { el, button, select, clock, $, status } from "./ui.js";

const INLINE_PILL_LIMIT = 10;

export function renderVariationPanel({
  choices,
  segment,
  cueId,
  resolve,
  nodes,
  media,
  records,
  drafts,
  syncTransitions,
  onToggleSync,
  pending,
  onCancelPending,
  onForcePending,
  browserOpen,
  onToggleBrowser,
  filter,
  onSelect,
}) {
  if (!segment || choices.length < 2) return null;

  const items = describeVariations(choices, {
    resolve,
    nodes,
    media,
    cueId,
    records,
    drafts,
  });
  const current = items.find((item) => item.id === segment.id) || items[0];
  const pendingItem = pending
    ? items.find((item) => item.id === pending.voice?.id)
    : null;

  const wrap = el("div", "", "var-panel");
  const bar = el("div", "", "var-bar");

  // Previous / Next stepping
  const prevBtn = button(
    "◀",
    () => onSelect(adjacentVariation(choices, segment.id, -1)),
    "icon-btn",
  );
  prevBtn.title = "Previous variation ([)";
  prevBtn.setAttribute("aria-label", "Previous variation");

  const nextBtn = button(
    "▶",
    () => onSelect(adjacentVariation(choices, segment.id, 1)),
    "icon-btn",
  );
  nextBtn.title = "Next variation (])";
  nextBtn.setAttribute("aria-label", "Next variation");

  bar.append(prevBtn);

  if (choices.length <= INLINE_PILL_LIMIT) {
    const pills = el("div", "", "var-pills");
    for (const item of items) {
      const isCurrent = item.id === segment.id;
      const isQueued = pendingItem?.id === item.id;
      const pill = button(
        String(item.number),
        () => onSelect(item.id),
        "var-pill" +
          (isCurrent ? " active" : "") +
          (isQueued ? " queued" : "") +
          (item.savedCount || item.hasDraft ? " has-mix" : ""),
      );
      pill.title =
        `Variation ${item.number} · ${clock(item.durationMs / 1000)} · ${item.layers}L` +
        (item.bpm ? ` · ${item.bpm} BPM` : "") +
        (item.shortBank ? ` · ${item.shortBank}` : "");
      pills.append(pill);
    }
    bar.append(pills, nextBtn);
  } else {
    const summaryText =
      `Var ${current.number} / ${choices.length} · ${clock(current.durationMs / 1000)} · ${current.layers}L` +
      (current.bpm ? ` · ${current.bpm} BPM` : "");
    const pickerBtn = button(
      summaryText + (browserOpen ? " ▴" : " ▾"),
      () => onToggleBrowser(!browserOpen),
      "var-trigger" + (browserOpen ? " open" : ""),
    );
    pickerBtn.title = "Browse and filter all " + choices.length + " variations";

    const jump = el("input", "", "var-jump");
    jump.type = "number";
    jump.min = "1";
    jump.max = String(choices.length);
    jump.placeholder = "#";
    jump.title = "Jump to variation number (Enter)";
    jump.setAttribute("aria-label", "Jump to variation number");
    jump.onkeydown = (e) => {
      if (e.key !== "Enter") return;
      const n = parseInt(jump.value, 10);
      if (n >= 1 && n <= choices.length) {
        jump.value = "";
        onSelect(choices[n - 1]);
      }
    };

    bar.append(pickerBtn, nextBtn, jump);
  }

  const shuffleBtn = button(
    "Shuffle",
    () => onSelect(randomVariation(choices, segment.id)),
    "ghost-btn",
  );
  shuffleBtn.title = "Jump to a random variation";

  const syncBtn = button(
    syncTransitions ? "Sync: Authored" : "Sync: Instant",
    () => onToggleSync(!syncTransitions),
    "ghost-btn" + (syncTransitions ? " active-chip" : ""),
  );
  syncBtn.title = syncTransitions
    ? "Uses Wwise authored transitions (NextBar/ExitMarker) when playing"
    : "Switches immediately when selecting a variation";

  bar.append(shuffleBtn, syncBtn);

  if (pending && pendingItem) {
    const badge = el("div", "", "pending-badge");
    badge.append(
      el(
        "span",
        `Queued → #${pendingItem.number} (${pending.sync || "sync"})`,
      ),
      button("Now", () => onForcePending(pendingItem.id), "tiny-btn primary"),
      button("✕", () => onCancelPending(), "tiny-btn"),
    );
    bar.append(badge);
  }

  wrap.append(bar);

  if (choices.length > INLINE_PILL_LIMIT && browserOpen) {
    wrap.append(
      buildVariationBrowser({
        items,
        currentId: segment.id,
        pendingId: pendingItem?.id || null,
        filter,
        onSelect,
        onClose: () => onToggleBrowser(false),
      }),
    );
  }

  return wrap;
}

function buildVariationBrowser({
  items,
  currentId,
  pendingId,
  filter,
  onSelect,
  onClose,
}) {
  const drawer = el("div", "", "var-browser");
  const controls = el("div", "", "var-browser-bar");
  const listWrap = el("div", "", "var-list");
  const countEl = el("span", "", "var-count");

  const banks = [...new Set(items.map((i) => i.bank).filter(Boolean))].sort();
  const anySaved = items.some((i) => i.savedCount || i.hasDraft);
  const anyTakes = items.some((i) => i.altTakeLayers > 0);
  const anyBpm = items.some((i) => i.bpm > 0);

  const search = el("input", "", "var-search");
  search.type = "search";
  search.placeholder = "Filter #, bank, marker, ID…";
  search.value = filter.query || "";
  search.setAttribute("aria-label", "Filter variations");

  const bankSelect =
    banks.length > 1 ? el("select", "", "var-filter") : null;
  if (bankSelect) {
    bankSelect.setAttribute("aria-label", "Filter by soundbank");
    bankSelect.add(new Option("All banks (" + banks.length + ")", ""));
    for (const b of banks) {
      const short = b
        .replace(/^(?:MUS|ENVP_Music|ENVA_Music|MXGS)_/i, "")
        .replaceAll("_", " ");
      bankSelect.add(new Option(short || b, b));
    }
    bankSelect.value = filter.bank || "";
  }

  const layersSelect = el("select", "", "var-filter");
  layersSelect.setAttribute("aria-label", "Filter by layer count");
  layersSelect.add(new Option("All layers", ""));
  layersSelect.add(new Option("Multi-layer (2+)", "multi"));
  layersSelect.add(new Option("Single layer", "single"));
  if (anyTakes) layersSelect.add(new Option("With alt takes", "takes"));
  layersSelect.value = filter.layers || "";

  const lengthSelect = el("select", "", "var-filter");
  lengthSelect.setAttribute("aria-label", "Filter by duration");
  lengthSelect.add(new Option("Any length", ""));
  lengthSelect.add(new Option("< 0:30", "short"));
  lengthSelect.add(new Option("0:30 – 2:00", "medium"));
  lengthSelect.add(new Option("> 2:00", "long"));
  lengthSelect.value = filter.length || "";

  const sortSelect = el("select", "", "var-filter");
  sortSelect.setAttribute("aria-label", "Sort variations");
  sortSelect.add(new Option("Order #", "index"));
  sortSelect.add(new Option("Longest", "duration-desc"));
  sortSelect.add(new Option("Shortest", "duration-asc"));
  sortSelect.add(new Option("Most layers", "layers-desc"));
  if (anyBpm) sortSelect.add(new Option("Tempo (BPM)", "bpm-desc"));
  sortSelect.value = filter.sort || "index";

  let savedToggle = null;
  if (anySaved) {
    savedToggle = button(
      "★ Mixed",
      () => {
        filter.onlySaved = !filter.onlySaved;
        savedToggle.classList.toggle("active-chip", filter.onlySaved);
        renderRows();
      },
      "ghost-btn" + (filter.onlySaved ? " active-chip" : ""),
    );
    savedToggle.title = "Show only variations with saved mixes or draft edits";
  }

  const closeBtn = button("✕", onClose, "icon-btn");
  closeBtn.title = "Collapse variation browser";

  const jumpActiveBtn = button(
    "",
    () => {
      listWrap.querySelector(".var-row.active")?.scrollIntoView({ block: "center" });
    },
    "tiny-btn",
  );
  jumpActiveBtn.title = "Scroll to active variation";

  controls.append(search);
  if (bankSelect) controls.append(bankSelect);
  controls.append(layersSelect, lengthSelect, sortSelect);
  if (savedToggle) controls.append(savedToggle);
  controls.append(jumpActiveBtn, countEl, closeBtn);

  function renderRows() {
    const matched = filterVariations(items, filter);
    const activePos = matched.findIndex((x) => x.id === currentId);
    const activeItem = activePos >= 0 ? matched[activePos] : null;
    jumpActiveBtn.hidden = !activeItem;
    if (activeItem) jumpActiveBtn.textContent = "Locate #" + activeItem.number;
    countEl.textContent =
      matched.length === items.length
        ? `${items.length}`
        : `${matched.length} / ${items.length}`;

    const frag = document.createDocumentFragment();
    for (const item of matched) {
      const row = el(
        "button",
        "",
        "var-row" +
          (item.id === currentId ? " active" : "") +
          (item.id === pendingId ? " queued" : ""),
      );
      row.type = "button";
      row.onclick = () => onSelect(item.id);

      row.append(
        el("span", "#" + item.number, "vr-num"),
        el("span", clock(item.durationMs / 1000), "vr-dur"),
        el(
          "span",
          item.layers + "L" + (item.altTakeLayers ? "+" : ""),
          "vr-layers",
        ),
        el("span", item.bpm ? item.bpm + " bpm" : "", "vr-bpm"),
        el(
          "span",
          item.markers.length
            ? item.markers.join(", ")
            : item.shortBank || item.id,
          "vr-meta",
        ),
      );

      if (item.savedCount || item.hasDraft) {
        const badge = el(
          "span",
          item.savedCount ? "★" + item.savedCount : "•",
          "vr-saved",
        );
        badge.title = item.savedCount
          ? `${item.savedCount} saved mix(es)`
          : "Unsaved mix draft";
        row.append(badge);
      }

      frag.append(row);
    }

    if (!matched.length) {
      frag.append(el("div", "No matching variations.", "var-empty"));
    }

    listWrap.replaceChildren(frag);
  }

  search.oninput = () => {
    filter.query = search.value;
    renderRows();
  };
  if (bankSelect) {
    bankSelect.onchange = () => {
      filter.bank = bankSelect.value;
      renderRows();
    };
  }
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

  renderRows();
  drawer.append(controls, listWrap);
  return drawer;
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
      (varIdx >= 0 ? ` · Variation #${varIdx + 1}` : " · Missing variation");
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
      chip.append(ren, del);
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
        button("✕", () => onDeleteRecord(rec), "preset-act"),
      );
      tray.append(chip);
    }
    container.append(tray);
  }

  return container;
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
    input = dialog.querySelector("input");
  if (heading) heading.textContent = title;
  input.value = initialName;
  input.setCustomValidity("");
  dialog.showModal();
  input.focus();
  input.select();
  dialog.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return;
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
    try {
      await save(name, existing);
      dialog.close();
    } catch (err) {
      status(err.message);
      dialog.close();
    }
  };
}
