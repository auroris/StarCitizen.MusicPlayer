import { el } from "./ui.ts";
import { faderFill, faderMax, faderMin, faderReadout, formatDb, resetHint as hintFor, snapToUnity } from "./GainFader/model.ts";

// The imperative fader, for the views not yet made components (GainFader/).

export function gainFader(label: string, { level, base, resettable, onLevel, onReset, onCommit }: { level: number; base: number; resettable?: boolean; onLevel: (db: number) => void; onReset?: () => void; onCommit?: () => void }) {
  const slider = el("input");
  slider.type = "range";
  slider.min = String(faderMin(base));
  slider.max = String(faderMax(base));
  slider.step = String(0.5);
  slider.value = String(level);
  slider.setAttribute("aria-label", label + " gain");
  slider.title = "Right-click for 0.0 dB. Double-click to reset to " + base.toFixed(1) + " dB";

  const value = el("output", formatDb(level) + " dB");
  const resetHint = hintFor(base, Boolean(resettable));
  value.title = resetHint;

  const highlight = (setting: number) => {
    value.classList.toggle("gain-edited", setting !== base);
    slider.style.backgroundSize = faderFill(slider.valueAsNumber, Number(slider.min), Number(slider.max));
  };
  highlight(level);
  const applyLevel = (v: number) => {
    onLevel(v);
    highlight(v);
    value.textContent = formatDb(v) + " dB";
  };
  let pointerInput = false;
  // Input since the last commit: a drag released at its starting value fires
  // no native change, yet onLevel already ran (and may have left Original).
  let dirty = false;
  const commit = () => {
    dirty = false;
    onCommit?.();
  };
  const commitIfDirty = () => dirty && commit();
  slider.onpointerdown = () => { pointerInput = true; };
  slider.onpointerup = commitIfDirty;
  slider.onkeydown = () => { pointerInput = false; };
  slider.onblur = () => { pointerInput = false; };
  slider.oninput = () => {
    dirty = true;
    const snapped = snapToUnity(slider.valueAsNumber, pointerInput);
    if (snapped !== slider.valueAsNumber) slider.value = String(snapped);
    applyLevel(slider.valueAsNumber);
  };
  slider.onchange = commitIfDirty;
  const commitLevel = (db: number) => {
    slider.value = String(db);
    applyLevel(db);
    commit();
  };
  slider.oncontextmenu = (event) => {
    event.preventDefault();
    commitLevel(0);
  };
  const resetToBase = () => {
    if (!resettable) return;
    if (onReset) {
      slider.value = String(base);
      value.textContent = formatDb(base) + " dB";
      onReset();
      highlight(base);
      commit();
    } else {
      commitLevel(base);
    }
  };
  slider.ondblclick = resetToBase;
  if (resettable) {
    value.tabIndex = 0;
    value.setAttribute("role", "button");
    value.onclick = resetToBase;
    value.onkeydown = event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        resetToBase();
      }
    };
  }

  function update(db: number, manual: boolean, setting: number) {
    const shown = faderReadout({ db, manual, setting, base, resettable: Boolean(resettable) });
    slider.max = String(faderMax(base, shown.shown));
    slider.value = String(Math.max(Number(slider.min), shown.shown));
    highlight(shown.highlighted);
    value.textContent = shown.text;
    value.title = shown.title;
    slider.setAttribute("aria-valuetext", value.textContent);
  }

  return { input: slider, value, update };
}
