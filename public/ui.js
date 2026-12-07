export const $ = (s) => document.querySelector(s);
export function el(tag, text = "", cls = "") {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
export function button(text, fn, cls = "") {
  const b = el("button", text, cls);
  b.type = "button";
  b.onclick = () =>
    Promise.resolve()
      .then(fn)
      .catch((err) => status(err.message));
  return b;
}
export function select(label, options, initial, change) {
  const wrap = el("label", label, "choice"),
    s = el("select");
  s.setAttribute("aria-label", label);
  for (const [id, name] of options) s.add(new Option(name, id));
  s.value = initial;
  s.onchange = () =>
    Promise.resolve(change(s.value)).catch((e) => status(e.message));
  wrap.append(s);
  return wrap;
}
// Whether keys pressed on the focused element are meant for it rather than
// for the player's shortcuts. Radios, checkboxes and sliders take no text.
export const typingTarget = (e) =>
  !!e?.isContentEditable ||
  e?.tagName === "TEXTAREA" ||
  e?.tagName === "SELECT" ||
  (e?.tagName === "INPUT" && !["radio", "checkbox", "range"].includes(e.type));
// Patch helpers for views that update nodes in place: the DOM is touched
// only when the value actually changes.
export const setText = (node, text) => {
  if (node.textContent !== text) node.textContent = text;
};
export const toggle = (node, cls, on) => {
  if (node.classList.contains(cls) !== on) node.classList.toggle(cls, on);
};
export const status = (text) => {
  const s = $("#status");
  if (s) s.textContent = text;
};
export const clean = (s) =>
  String(s)
    .replace(/^MUS_Enter_Location_|^Play_|^MUS_/i, "")
    .replaceAll("_", " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2");
export const clock = (s) =>
  Math.floor(Math.max(0, s) / 60) +
  ":" +
  String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0");
