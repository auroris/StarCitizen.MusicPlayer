// DOM helpers for the Music Logic view, which patches its nodes in place
// many times a second: writes that skip an unchanged value, ordered
// placement that never detaches a node already in place, and the ghost
// playhead a history line shows on a seek bar.
import { el, setText } from "./ui.js";
import { fraction, historyTime } from "./live-view-model.js";

export const setAttr = (node, name, value) => {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value);
};
export const setPercent = (node, prop, f) => {
  const v = (f * 100).toFixed(2) + "%";
  if (node.style[prop] !== v) node.style[prop] = v;
};

// Puts `nodes` into `box` in order with the fewest moves: nodes already in
// place are never detached, so a focused or dragged control survives.
export function place(box, nodes) {
  const keep = new Set(nodes);
  for (const child of [...box.children]) if (!keep.has(child)) child.remove();
  nodes.forEach((node, i) => {
    if (box.children[i] !== node)
      box.insertBefore(node, box.children[i] ?? null);
  });
}

// One node per item, rebuilt when its signature changes, patched otherwise.
export function keyed(box) {
  const cache = new Map();
  return (items, keyOf, sigOf, build, patch) => {
    const seen = new Set();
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
      patch(hit, item);
      return hit.node;
    });
    for (const key of cache.keys()) if (!seen.has(key)) cache.delete(key);
    place(box, nodes);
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
export function placeGhost(g, at, when, duration) {
  g.at.hidden = at == null;
  g.when.hidden = at == null || when == null;
  if (at == null) return;
  setPercent(g.at, "left", fraction(at, duration));
  setText(g.label, historyTime(at));
  if (when != null) setPercent(g.when, "left", fraction(when, duration));
}
