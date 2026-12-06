import { $, el, button, clock } from "./ui.js";
export function transportView(
  selected,
  segment,
  { position, running, onToggle, onStop, onSeek, onDownload },
) {
  const hero = el("div", "", "hero");
  hero.append(
    el("div", [...selected.locations].join(" · "), "kicker"),
    el("h2", selected.name),
  );
  const controls = el("div", "", "controls");

  controls.append(
    button(running ? "Pause" : "▶ Play", onToggle, "primary"),
    button("Stop", onStop),
    button("Download", onDownload),
    el("span", "", "time"),
  );
  hero.append(controls);
  if (segment) {
    const seek = el("input");
    seek.id = "seek";
    seek.type = "range";
    seek.min = 0;
    seek.max = segment.durationMs / 1000;
    seek.step = 0.01;
    seek.value = position;
    seek.setAttribute("aria-label", "Seek");
    seek.oninput = () => {
      seek.dataset.drag = "yes";
      $(".time").textContent = clock(+seek.value) + " / " + clock(+seek.max);
    };
    seek.onchange = () => {
      delete seek.dataset.drag;
      onSeek(+seek.value);
    };
    hero.append(seek);
  }
  return hero;
}
