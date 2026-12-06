import { el, button } from "./ui.js";

export function mixerStrip(
  label,
  id,
  {
    level,
    base,
    custom,
    muted,
    solo,
    takes = [],
    activeTake,
    onTake,
    onLevel,
    onLevelCommit,
    onMute,
    onSolo,
    refresh,
  },
) {
  const master = id === null;
  const card = el(
    "div",
    "",
    "strip" +
      (master ? " master" : "") +
      (custom && muted ? " is-muted" : "") +
      (custom && solo ? " is-solo" : ""),
  );

  const head = el("div", "", "strip-head");
  const title = el("strong", label);
  title.title = master ? "Master output" : label + " · " + id;
  head.append(title);

  if (!master && takes.length > 1 && onTake) {
    const takeSel = el("select", "", "take-select");
    takeSel.setAttribute("aria-label", label + " take");
    takeSel.title = "Select alternate take for " + label;
    takes.forEach((tid, idx) => takeSel.add(new Option("T" + (idx + 1), tid)));
    takeSel.value = activeTake ?? takes[0];
    takeSel.onchange = () => onTake(takeSel.value);
    head.append(takeSel);
  }

  const bay = el("div", "", "fader-bay");
  const slider = el("input");
  slider.type = "range";
  slider.min = Math.min(-96, base);
  slider.max = Math.max(12, base);
  slider.step = 0.5;
  slider.value = level;
  slider.setAttribute("aria-label", label + " gain");
  slider.title = "Double-click to reset to " + base.toFixed(1) + " dB";

  const meters = el("div", "", "meters" + (master ? " stereo" : ""));
  for (const k of master ? ["left", "right"] : [id]) {
    const meterWrap = el("div", "", "meter-col");
    const fill = el("div", "", "meter-fill");
    fill.dataset.signal = k;
    fill.setAttribute("aria-label", label + " level " + k);
    meterWrap.append(fill);
    meters.append(meterWrap);
  }
  bay.append(slider, meters);

  const formatDb = (v) => (v > 0 ? "+" : "") + Number(v).toFixed(1);
  const value = el("output", formatDb(level) + " dB");
  value.title = "Click to reset to " + formatDb(base) + " dB";

  const applyLevel = (v) => {
    onLevel(v);
    value.textContent = formatDb(v) + " dB";
  };
  slider.oninput = () => applyLevel(Number(slider.value));
  slider.onchange = onLevelCommit || refresh;
  const resetToBase = () => {
    slider.value = base;
    applyLevel(base);
    (onLevelCommit || refresh)();
  };
  slider.ondblclick = resetToBase;
  value.onclick = resetToBase;

  card.append(head, bay, value);

  if (master) {
    const clip = el("span", "CLIP", "clip-light");
    clip.id = "clip-light";
    card.append(clip);
  } else {
    const buttons = el("div", "", "strip-buttons");
    for (const [text, full, active, action, cls] of [
      ["M", "Mute", muted, onMute, "btn-mute"],
      ["S", "Solo", solo, onSolo, "btn-solo"],
    ]) {
      const b = button(
        text,
        () => {
          action();
          refresh();
        },
        cls + (custom && active ? " on" : ""),
      );
      b.title = label + " " + full;
      b.setAttribute("aria-label", label + " " + full);
      b.setAttribute("aria-pressed", String(Boolean(custom && active)));
      buttons.append(b);
    }
    card.append(buttons);
  }
  return card;
}
