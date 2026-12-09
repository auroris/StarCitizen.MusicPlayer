export const $ = <E extends HTMLElement = HTMLElement>(s: string) => document.querySelector<E>(s)!;
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, text: string | number = "", cls = "") {
  const e = document.createElement(tag);
  e.textContent = String(text);
  if (cls) e.className = cls;
  return e;
}
export function button(text: string, fn: () => unknown, cls = "") {
  const b = el("button", text, cls);
  b.type = "button";
  b.onclick = () =>
    Promise.resolve()
      .then(fn)
      .catch((err) => status(err.message));
  return b;
}
// Whether keys pressed on the focused element are meant for it rather than
// for the player's shortcuts. Radios, checkboxes and sliders take no text.
export const typingTarget = (e: (HTMLElement & { type?: string }) | null | undefined) =>
  !!e?.isContentEditable ||
  e?.tagName === "TEXTAREA" ||
  e?.tagName === "SELECT" ||
  (e?.tagName === "INPUT" && !["radio", "checkbox", "range"].includes(e.type ?? ""));
// Patch helpers for views that update nodes in place: the DOM is touched
// only when the value actually changes.
export const setText = (node: Node, text: string) => {
  if (node.textContent !== text) node.textContent = String(text);
};
export const toggle = (node: Element, cls: string, on: boolean) => {
  if (node.classList.contains(cls) !== on) node.classList.toggle(cls, on);
};
// The status line, for code that has no status store at hand: the entry
// hands it the store's say() (shell/mount.ts).
let say = (_text: string) => {};
export const setStatusSink = (sink: (text: string) => void) => void (say = sink);
export const status = (text: string) => say(text);
export { clean } from "../../catalog/display-name.ts";
export const clock = (s: number) =>
  Math.floor(Math.max(0, s) / 60) +
  ":" +
  String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0");
