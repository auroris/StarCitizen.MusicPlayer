import { el } from "./ui.ts";
import { paintMeter } from "./LevelMeter/model.ts";

// The imperative meter, for the views not yet made components (LevelMeter/).
export function levelMeter(label: string) {
  const root = el("div", "", "meter-col");
  const fill = el("div", "", "meter-fill");
  fill.setAttribute("aria-label", label);
  root.append(fill);
  return { root, update: (peak: number) => paintMeter(fill, peak) };
}
