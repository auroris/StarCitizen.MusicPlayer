// The Versions bar over the detail panel (it becomes a component in phase 5b).
import type { VersionsTab } from "../../state/panes.ts";
import type { ChoiceId } from "../../catalog/library.ts";
import type { VariationBarOptions } from "./variation-model.ts";
import { adjacentVariation } from "../../catalog/variation-state.ts";
import { variationBarModel } from "./variation-model.ts";
import { el, button } from "../primitives/ui.ts";

type Select = (id: ChoiceId) => void;
interface PanelOptions extends Omit<VariationBarOptions, "segment" | "current"> {
  segment: { id: ChoiceId } | null;
  onOpenPane(tab: VersionsTab): void;
  onSelect: Select;
}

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
