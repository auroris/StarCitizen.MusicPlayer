// Whether the listener is at work on a control in `box`: the pointer over it
// or pressed in it, one of its selects open, or a key pressed in it within
// the last `linger` ms. `settled` is called each time all of that has ended,
// so whatever was held back can land. dispose() takes the listeners off.
export function watchUse(box: HTMLElement, settled: () => void, linger = 1500) {
  let over = false,
    pressed = false,
    open: EventTarget | null = null,
    typing: ReturnType<typeof setTimeout> | undefined;
  const busy = () => over || pressed || open != null || typing != null;
  const check = () => {
    if (!busy()) settled();
  };
  const isSelect = (t: EventTarget | null) => (t as Element | null)?.tagName === "SELECT";
  const abort = new AbortController(),
    signal = abort.signal;
  box.addEventListener("pointerenter", () => (over = true), { signal });
  box.addEventListener("pointerleave", () => {
    over = false;
    check();
  }, { signal });
  box.addEventListener("pointerdown", (ev) => {
    pressed = true;
    // A second press on an open select closes it.
    if (isSelect(ev.target)) open = open === ev.target ? null : ev.target;
  }, { signal });
  const surface = box.ownerDocument?.defaultView;
  const up = () => {
    if (!pressed) return;
    pressed = false;
    check();
  };
  surface?.addEventListener("pointerup", up, { capture: true, signal });
  surface?.addEventListener("pointercancel", up, { capture: true, signal });
  box.addEventListener("keydown", (ev) => {
    if (isSelect(ev.target) && ["Escape", "Enter", "Tab"].includes(ev.key)) open = null;
    clearTimeout(typing);
    typing = setTimeout(() => {
      typing = undefined;
      check();
    }, linger);
  }, { signal });
  const shut = (ev: Event) => {
    if (ev.target !== open) return;
    open = null;
    check();
  };
  box.addEventListener("change", shut, { signal });
  box.addEventListener("focusout", shut, { signal });
  return {
    get busy() {
      return busy();
    },
    dispose() {
      clearTimeout(typing);
      typing = undefined;
      abort.abort();
    },
  };
}
