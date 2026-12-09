import { el } from "../ui.ts";

export function levelMeter(label: string) {
  const root = el("div", "", "meter-col");
  const fill = el("div", "", "meter-fill");
  fill.setAttribute("aria-label", label);
  root.append(fill);

  function update(peak: number) {
    fill.style.height = Math.round(Math.max(0, Math.min(1, peak)) * 100) + "%";
    fill.classList.toggle("hot", peak >= 0.8 && peak < 1);
    fill.classList.toggle("clip", peak >= 1);
  }

  return { root, update };
}
