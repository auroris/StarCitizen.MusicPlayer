// The layout store: whether the track list is folded away and how wide it
// is, both remembered in prefs. `sidebarWidth` is the width asked for (null:
// the stylesheet's default); the workspace clamps what it shows.
import { signal } from "@preact/signals-core";
import type { prefs as createPrefs } from "./prefs.ts";

const WIDTH_KEY = "sc-music-sidebar-width";
const COLLAPSED_KEY = "sc-music-sidebar-collapsed";
export const SIDEBAR_MIN = 160;

// The widest the sidebar may be: room is kept for the versions pane and 360px
// of detail, but never below the minimum.
export const sidebarMax = (workspaceWidth: number, versionsWidth: number) =>
  Math.max(SIDEBAR_MIN, workspaceWidth - versionsWidth - 360);

export const clampSidebar = (width: number, workspaceWidth: number, versionsWidth: number) =>
  Math.min(sidebarMax(workspaceWidth, versionsWidth), Math.max(SIDEBAR_MIN, width));

export function createLayout(prefs: ReturnType<typeof createPrefs>) {
  const saved = Number(prefs.get(WIDTH_KEY));
  const sidebarWidth = signal<number | null>(Number.isFinite(saved) && saved >= SIDEBAR_MIN ? saved : null);
  const sidebarCollapsed = signal(prefs.get(COLLAPSED_KEY) === "1");
  return {
    sidebarWidth,
    sidebarCollapsed,
    // Folds the track list away (true), back (false), or the other way (no argument).
    toggleSidebar(next?: boolean) {
      const collapsed = typeof next === "boolean" ? next : !sidebarCollapsed.peek();
      sidebarCollapsed.value = collapsed;
      prefs.set(COLLAPSED_KEY, collapsed ? "1" : "0");
    },
    // The width asked for, clamped to what the workspace has room for.
    resize(width: number, workspaceWidth: number, versionsWidth: number) {
      sidebarWidth.value = clampSidebar(width, workspaceWidth, versionsWidth);
    },
    // The width the sidebar was drawn at, kept for the next visit.
    saveWidth(drawn: number) {
      prefs.set(WIDTH_KEY, String(drawn));
    },
  };
}
export type Layout = ReturnType<typeof createLayout>;
