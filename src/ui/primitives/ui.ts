// Small helpers the views share: what a key press is meant for, names
// cleaned for display, and times as m:ss.
// Whether keys pressed on the focused element are meant for it rather than
// for the player's shortcuts. Radios, checkboxes and sliders take no text.
export const typingTarget = (e: (HTMLElement & { type?: string }) | null | undefined) =>
  !!e?.isContentEditable ||
  e?.tagName === "TEXTAREA" ||
  e?.tagName === "SELECT" ||
  (e?.tagName === "INPUT" && !["radio", "checkbox", "range"].includes(e.type ?? ""));
export { clean } from "../../catalog/display-name.ts";
export const clock = (s: number) =>
  Math.floor(Math.max(0, s) / 60) +
  ":" +
  String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0");
