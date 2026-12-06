import { el, button } from "./ui.js";
export function mixerStrip(
  label,
  id,
  { level, base, custom, muted, solo, onLevel, onMute, onSolo, refresh },
) {
  const master = id === null;
  const card = el("div", "", "strip" + (master ? " master" : ""));
  const value = el("output", level + " dB"),
    slider = el("input");
  slider.type = "range";
  slider.min = Math.min(-96, base);
  slider.max = Math.max(12, base);
  slider.step = 0.5;
  slider.value = level;
  slider.setAttribute("aria-label", label + " gain");
  const meters = el("div", "", "meters");
  for (const k of master ? ["left", "right"] : [id]) {
    const meter = el("meter");
    meter.min = 0;
    meter.max = 1;
    meter.dataset.signal = k;
    meter.setAttribute("aria-label", label + " level " + k);
    meters.append(meter);
  }
  const setLevel = () => {
    const v = Number(slider.value);
    onLevel(v);
    value.textContent = v + " dB";
  };
  slider.oninput = setLevel;
  slider.onchange = refresh;
  slider.ondblclick = () => {
    slider.value = base;
    setLevel();
  };
  card.append(el("strong", label), meters, slider, value);
  if (master) {
    const clip = el("span", "Clip", "clip-light");
    clip.id = "clip-light";
    card.append(clip);
  } else {
    const buttons = el("div", "", "strip-buttons");
    for (const [text, active, action] of [
      ["Mute", muted, onMute],
      ["Solo", solo, onSolo],
    ]) {
      const b = button(
        text,
        () => {
          action();
          refresh();
        },
        custom && active ? "on" : "",
      );
      b.setAttribute("aria-label", label + " " + text);
      b.setAttribute("aria-pressed", custom && active);
      buttons.append(b);
    }
    card.append(buttons);
  }
  return card;
}
