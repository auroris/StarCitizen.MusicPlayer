import { el } from "../ui.js";

export function parameterSlider(parameter, change) {
  const input = el("input", "", "parameter-rail");
  const value = el("output");
  input.type = "range";
  input.step = "any";
  input.setAttribute("aria-label", parameter.name);
  let initial;
  let gesture, drag;
  const release = () => {
    drag?.abort();
    drag = undefined;
    delete input.dataset.drag;
    gesture = undefined;
  };
  input.addEventListener("pointerdown", () => {
    release();
    drag = new AbortController();
    input.dataset.drag = "yes";
    const options = { signal: drag.signal, capture: true };
    const surface = input.ownerDocument?.defaultView ?? input;
    surface.addEventListener("pointerup", release, options);
    surface.addEventListener("pointercancel", release, options);
    surface.addEventListener("blur", release, { signal: drag.signal });
  });
  input.addEventListener("change", () => { if (!drag) release(); });
  function show(number) {
    const text = String(Number(number.toPrecision(4)));
    if (value.textContent !== text) value.textContent = text;
  }
  input.oninput = () => {
    show(Number(input.value));
    change(Number(input.value), gesture ??= {});
  };
  input.ondblclick = () => {
    input.value = initial;
    show(initial);
    change(null);
  };
  function update(p, actual = p.value) {
    initial = p.initial;
    if (!drag) {
      if (input.min !== String(p.min)) input.min = String(p.min);
      if (input.max !== String(p.max)) input.max = String(p.max);
      if (Number(input.value) !== p.value || input.value === "") input.value = p.value;
      show(p.value);
    }
    const span = input.max - input.min;
    const fraction = span > 0 ? Math.min(1, Math.max(0, (actual - input.min) / span)) : 0;
    input.style.backgroundSize = (fraction * 100) + "% 3px, 100% 3px";
  }
  update(parameter, parameter.actual);
  return { input, value, update };
}
