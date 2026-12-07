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
    registerLevel,
    onLevel,
    onReset,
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
  slider.title = "Right-click for 0.0 dB. Double-click to reset to " + base.toFixed(1) + " dB.";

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
  let pointerInput = false;
  slider.onpointerdown = () => { pointerInput = true; };
  slider.onkeydown = () => { pointerInput = false; };
  slider.onblur = () => { pointerInput = false; };
  slider.oninput = () => {
    if (pointerInput && Math.abs(slider.valueAsNumber) <= 1) slider.value = "0";
    applyLevel(slider.valueAsNumber);
  };
  slider.onchange = onLevelCommit || refresh;
  const commitLevel = (db) => {
    slider.value = db;
    applyLevel(db);
    (onLevelCommit || refresh)();
  };
  slider.oncontextmenu = (event) => {
    event.preventDefault();
    commitLevel(0);
  };
  const resetToBase = () => {
    if (onReset) {
      slider.value = base;
      value.textContent = formatDb(base) + " dB";
      onReset();
      (onLevelCommit || refresh)();
    } else {
      commitLevel(base);
    }
  };
  slider.ondblclick = resetToBase;
  if (custom || master) {
    value.tabIndex = 0;
    value.setAttribute("role", "button");
    value.onclick = resetToBase;
    value.onkeydown = event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        resetToBase();
      }
    };
  } else value.title = "Effective layer gain";

  card.append(head, bay, value);

  if (!master) {
    const effective = el("small", "", "effective-level");
    effective.title = "Effective layer gain before master volume";
    card.append(effective);
    registerLevel((db, manual, setting) => {
      const text = Number.isFinite(db) ? formatDb(db) + " dB" : "−∞ dB";
      effective.hidden = !manual;
      if (manual) effective.textContent = "Effective " + text;
      const shown = manual ? setting : db;
      slider.max = Math.max(12, base, Number.isFinite(shown) ? shown : 0);
      slider.value = Math.max(Number(slider.min), shown);
      value.textContent = manual ? formatDb(setting) + " dB" : text;
      slider.setAttribute("aria-valuetext", value.textContent);
    });
  }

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
