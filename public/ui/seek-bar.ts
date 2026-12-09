import { clock, el } from "../ui.ts";

export const timeLabel = (position: number, duration: number) =>
  clock(position) + " / " + clock(duration);

export function seekBar(label: string, onSeek: (seconds: number) => void, track?: HTMLElement) {
  const input = el("input", "", "seek-slider");
  const time = el("span", "", "time");
  input.type = "range";
  input.min = "0";
  input.step = "0.01";
  input.setAttribute("aria-label", label);

  let dragging = false;
  const release = () => { dragging = false; };
  input.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    input.setPointerCapture?.(event.pointerId);
    dragging = true;
  });
  for (const event of ["pointerup", "pointercancel", "lostpointercapture", "blur"])
    input.addEventListener(event, release);

  function paintTrack() {
    const percent = Number(input.max) > 0 ? 100 * Number(input.value) / Number(input.max) : 0;
    (track ?? input).style.backgroundSize = percent + "% 4px, 100% 4px";
  }
  input.oninput = () => {
    paintTrack();
    time.textContent = timeLabel(Number(input.value), Number(input.max));
  };
  input.onchange = () => {
    release();
    onSeek(Number(input.value));
  };

  function update(position: number, duration: number) {
    if (dragging) return false;
    const max = String(Math.max(0, duration || 0));
    if (input.max !== max) input.max = max;
    if (Math.abs(Number(input.value) - position) > 0.005) input.value = String(position);
    paintTrack();
    const text = timeLabel(position, duration);
    if (time.textContent !== text) time.textContent = text;
    return true;
  }

  return { input, time, update };
}
