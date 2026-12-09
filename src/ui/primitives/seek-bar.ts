import { el } from "./ui.ts";
import { playedFill, seekMax, timeLabel } from "./SeekBar/model.ts";

// The imperative seek bar, for the views not yet made components (SeekBar/).
export { timeLabel };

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
    (track ?? input).style.backgroundSize = playedFill(Number(input.value), Number(input.max));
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
    const max = seekMax(duration);
    if (input.max !== max) input.max = max;
    if (Math.abs(Number(input.value) - position) > 0.005) input.value = String(position);
    paintTrack();
    const text = timeLabel(position, duration);
    if (time.textContent !== text) time.textContent = text;
    return true;
  }

  return { input, time, update };
}
