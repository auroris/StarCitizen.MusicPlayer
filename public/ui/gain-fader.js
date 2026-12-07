import { el } from "../ui.js";

export function gainFader(label, { level, base, resettable, onLevel, onReset, onCommit }) {
  const slider = el("input");
  slider.type = "range";
  slider.min = Math.min(-96, base);
  slider.max = Math.max(12, base);
  slider.step = 0.5;
  slider.value = level;
  slider.setAttribute("aria-label", label + " gain");
  slider.title = "Right-click for 0.0 dB. Double-click to reset to " + base.toFixed(1) + " dB";

  const formatDb = (v) => (v > 0 ? "+" : "") + Number(v).toFixed(1);
  const value = el("output", formatDb(level) + " dB");
  const resetHint = resettable ? "Click to reset to " + formatDb(base) + " dB" : "";
  value.title = resetHint;

  const highlight = (setting) => {
    value.classList.toggle("gain-edited", setting !== base);
    const percent = 100 * (slider.value - slider.min) / (slider.max - slider.min);
    slider.style.backgroundSize = "4px " + percent + "%, 4px 100%";
  };
  highlight(level);
  const applyLevel = (v) => {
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
    if (pointerInput && Math.abs(slider.valueAsNumber) <= 1) slider.value = "0";
    applyLevel(slider.valueAsNumber);
  };
  slider.onchange = commitIfDirty;
  const commitLevel = (db) => {
    slider.value = db;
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
      slider.value = base;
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

  function update(db, manual, setting) {
    const text = Number.isFinite(db) ? formatDb(db) + " dB" : "−∞ dB";
    const shown = manual ? setting : db;
    slider.max = Math.max(12, base, Number.isFinite(shown) ? shown : 0);
    slider.value = Math.max(Number(slider.min), shown);
    highlight(manual ? setting : base);
    value.textContent = manual ? formatDb(setting) + " dB" : text;
    value.title = manual && value.textContent !== text
      ? ["Applied gain before master volume: " + text, resetHint].filter(Boolean).join("\n")
      : resetHint;
    slider.setAttribute("aria-valuetext", value.textContent);
  }

  return { input: slider, value, update };
}
