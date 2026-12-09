import { el } from "../ui.ts";

interface Rail { name: string; min: number; max: number; initial: number; value: number; actual?: number }

export function parameterSlider(parameter: Rail, change: (value: number | null, gesture?: object) => void) {
  const input = el("input", "", "parameter-rail");
  const value = el("output");
  input.type = "range";
  input.step = "any";
  input.setAttribute("aria-label", parameter.name);
  let initial: number;
  let gesture: object | undefined, drag: AbortController | undefined;
  // Where the rail was when the drag began, and the value it last gave. A
  // range input reads its value from where the pointer is on the rail, so a
  // rail that moves or resizes mid-drag would set whatever value now lies
  // under the pointer, often an extreme one. Once it has moved, the drag
  // gives no more values; the listener lets go and takes hold again.
  let start: DOMRect | undefined, good: string, shifted: boolean;
  const railMoved = () => {
    const now = input.getBoundingClientRect();
    return Math.abs(now.left - start!.left) > 0.5 || Math.abs(now.width - start!.width) > 0.5;
  };
  const release = () => {
    drag?.abort();
    drag = undefined;
    start = undefined;
    shifted = false;
    delete input.dataset.drag;
    gesture = undefined;
  };
  input.addEventListener("pointerdown", () => {
    release();
    drag = new AbortController();
    input.dataset.drag = "yes";
    start = input.getBoundingClientRect();
    good = input.value;
    const options = { signal: drag.signal, capture: true };
    const surface = input.ownerDocument?.defaultView ?? input;
    surface.addEventListener("pointerup", release, options);
    surface.addEventListener("pointercancel", release, options);
    surface.addEventListener("blur", release, { signal: drag.signal });
  });
  input.addEventListener("change", () => { if (!drag) release(); });
  function show(number: number) {
    const text = String(Number(number.toPrecision(4)));
    if (value.textContent !== text) value.textContent = text;
  }
  input.oninput = () => {
    if (drag && start && (shifted ||= railMoved())) {
      input.value = good;
      return;
    }
    good = input.value;
    show(Number(input.value));
    change(Number(input.value), gesture ??= {});
  };
  input.ondblclick = () => {
    input.value = String(initial);
    show(initial);
    change(null);
  };
  function update(p: Rail, actual = p.value) {
    initial = p.initial;
    if (!drag) {
      if (input.min !== String(p.min)) input.min = String(p.min);
      if (input.max !== String(p.max)) input.max = String(p.max);
      if (Number(input.value) !== p.value || input.value === "") input.value = String(p.value);
      show(p.value);
    }
    const span = Number(input.max) - Number(input.min);
    const fraction = span > 0 ? Math.min(1, Math.max(0, (actual - Number(input.min)) / span)) : 0;
    input.style.backgroundSize = (fraction * 100) + "% 3px, 100% 3px";
  }
  update(parameter, parameter.actual);
  return { input, value, update };
}
