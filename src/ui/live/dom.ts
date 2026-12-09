// DOM helpers for the Music Logic view, which patches its nodes in place
// many times a second: writes that skip an unchanged value, ordered
// placement that never detaches a node already in place, and the ghost
// playhead a history line shows on a seek bar.
import { el, setText } from "../primitives/ui.ts";
import { fraction, historyTime } from "./view-model.ts";

export const setAttr = (node: Element, name: string, value: string) => {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value);
};
export const setPercent = (node: HTMLElement, prop: "left" | "width", f: number) => {
  const v = (f * 100).toFixed(2) + "%";
  if (node.style[prop] !== v) node.style[prop] = v;
};

// Puts `nodes` into `box` in order with the fewest moves: nodes already in
// place are never detached, so a focused or dragged control survives.
export function place(box: Element, nodes: Element[]) {
  const keep = new Set(nodes);
  for (const child of [...box.children]) if (!keep.has(child)) child.remove();
  nodes.forEach((node, i) => {
    if (box.children[i] !== node)
      box.insertBefore(node, box.children[i] ?? null);
  });
}

// One node per item, rebuilt when its signature changes, patched otherwise.
// While `held()` says the listener is at work in the box, nothing in it is
// rebuilt, taken away or moved: items still there are patched, new ones go
// on the end, and those that went stay in place, classed "gone", until the
// next render after the hold ends sorts the box out.
export function keyed<Item, Row extends { node: HTMLElement; sig?: string }>(box: Element, held = () => false) {
  const cache = new Map<string, Row>();
  return (items: Item[], keyOf: (item: Item) => string, sigOf: (item: Item) => string, build: (item: Item) => Row, patch: (row: Row, item: Item) => void) => {
    const seen = new Set<string>();
    if (held()) {
      for (const item of items) {
        const key = keyOf(item);
        seen.add(key);
        let hit = cache.get(key);
        if (!hit) {
          hit = build(item);
          hit.sig = sigOf(item);
          cache.set(key, hit);
          box.append(hit.node);
        }
        patch(hit, item);
      }
      for (const [key, hit] of cache) hit.node.classList.toggle("gone", !seen.has(key));
      return;
    }
    const nodes = items.map((item) => {
      const key = keyOf(item),
        sig = sigOf(item);
      seen.add(key);
      let hit = cache.get(key);
      if (!hit || hit.sig !== sig) {
        hit = build(item);
        hit.sig = sig;
        cache.set(key, hit);
      }
      hit.node.classList.remove("gone");
      patch(hit, item);
      return hit.node;
    });
    for (const key of cache.keys()) if (!seen.has(key)) cache.delete(key);
    place(box, nodes);
  };
}

// Whether the listener is at work on a control in `box`: the pointer over it
// or pressed in it, one of its selects open, or a key pressed in it within
// the last `linger` ms. `settled` is called each time all of that has ended,
// so whatever was held back can land.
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
  box.addEventListener("pointerenter", () => (over = true));
  box.addEventListener("pointerleave", () => {
    over = false;
    check();
  });
  box.addEventListener("pointerdown", (ev) => {
    pressed = true;
    // A second press on an open select closes it.
    if (isSelect(ev.target)) open = open === ev.target ? null : ev.target;
  });
  const surface = box.ownerDocument?.defaultView;
  const up = () => {
    if (!pressed) return;
    pressed = false;
    check();
  };
  surface?.addEventListener("pointerup", up, true);
  surface?.addEventListener("pointercancel", up, true);
  box.addEventListener("keydown", (ev) => {
    if (isSelect(ev.target) && ["Escape", "Enter", "Tab"].includes(ev.key)) open = null;
    clearTimeout(typing);
    typing = setTimeout(() => {
      typing = undefined;
      check();
    }, linger);
  });
  const shut = (ev: Event) => {
    if (ev.target !== open) return;
    open = null;
    check();
  };
  box.addEventListener("change", shut);
  box.addEventListener("focusout", shut);
  return {
    get busy() {
      return busy();
    },
    dispose() {
      clearTimeout(typing);
      typing = undefined;
      surface?.removeEventListener("pointerup", up, true);
      surface?.removeEventListener("pointercancel", up, true);
    },
  };
}

// A ghost playhead for a seek bar's tick overlay: where the history line
// pointed at happened (with its time), and where its transition lands.
export function ghostMarks() {
  const at = el("span", "", "live-ghost"),
    label = el("span", "", "live-ghost-time"),
    when = el("span", "", "live-tick landing pointed live-ghost-when");
  at.append(label);
  at.hidden = when.hidden = true;
  return { at, label, when };
}
// Puts the ghost at `at` (and the landing at `when`) seconds of a bar
// `duration` long; with `at` null it goes.
export function placeGhost(g: ReturnType<typeof ghostMarks>, at: number | null, when?: number | null, duration = 0) {
  g.at.hidden = at == null;
  g.when.hidden = at == null || when == null;
  if (at == null) return;
  setPercent(g.at, "left", fraction(at, duration));
  setText(g.label, historyTime(at));
  if (when != null) setPercent(g.when, "left", fraction(when, duration));
}
