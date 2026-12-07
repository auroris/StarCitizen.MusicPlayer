import { gainFader } from "./ui/gain-fader.js";
import { levelMeter } from "./ui/level-meter.js";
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
    registerMeters,
    onLevel,
    onRelease,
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
  const fader = gainFader(label, {
    level, base, resettable: custom || master, onLevel,
    onReset: master ? onRelease : () => onLevel(base),
    onCommit: custom ? undefined : refresh,
  });
  const meters = el("div", "", "meters" + (master ? " stereo" : ""));
  const channels = (master ? ["left", "right"] : [String(id)]).map(key => {
    const meter = levelMeter(label + " level " + key);
    meters.append(meter.root);
    return { key, meter };
  });
  bay.append(fader.input, meters);
  card.append(head, bay, fader.value);

  if (!master) {
    const release = button("R", onRelease, "release-gain");
    release.title = "Return " + label + " gain to game control";
    release.setAttribute("aria-label", release.title);
    release.hidden = true;
    card.append(release);
    const effective = el("small", "", "effective-level");
    effective.title = "Effective layer gain before master volume";
    card.append(effective);
    registerLevel((db, manual, setting) => {
      const text = fader.update(db, manual, setting);
      release.hidden = !manual;
      effective.hidden = !manual;
      if (manual) effective.textContent = "Effective " + text;
    });
  }

  let clip;
  if (master) {
    clip = el("span", "CLIP", "clip-light");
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
  registerMeters(readPeak => {
    let clipped = false;
    for (const { key, meter } of channels) {
      const peak = readPeak(key);
      meter.update(peak);
      if (peak >= 1) clipped = true;
    }
    clip?.classList.toggle("over", clipped);
  });
  return card;
}
