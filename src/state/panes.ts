// The panes store: whether the Versions pane is open and on which tab ("cue"
// or "shared"), remembered across launches in `prefs`, and whether the
// Library's timeline is open. Reading `open`, `tab` or `timelineOpen` inside
// an effect subscribes to it.
import { signal } from "@preact/signals-core";

export type VersionsTab = "cue" | "shared";
export const PANE_OPEN_KEY = "sc-music-versions-open";
export const PANE_TAB_KEY = "sc-music-versions-tab";

export function createPanes(prefs: ReturnType<typeof import('./prefs.ts').prefs>) {
  const savedTab = prefs.get(PANE_TAB_KEY);
  const open = signal(prefs.get(PANE_OPEN_KEY) === "1"),
    tab = signal<VersionsTab>(savedTab === "cue" || savedTab === "shared" ? savedTab : "cue"),
    timelineOpen = signal(true);
  const save = () => {
    prefs.set(PANE_OPEN_KEY, open.value ? "1" : "0");
    prefs.set(PANE_TAB_KEY, tab.value);
  };
  return {
    get open() {
      return open.value;
    },
    get tab() {
      return tab.value;
    },
    get timelineOpen() {
      return timelineOpen.value;
    },
    // A tab's button: opens the pane on it, or closes the pane already on it.
    toggle(next: VersionsTab) {
      if (open.value && tab.value === next) open.value = false;
      else {
        open.value = true;
        tab.value = next;
      }
      save();
    },
    // False when it was closed already.
    close() {
      if (!open.value) return false;
      open.value = false;
      save();
      return true;
    },
    // False when it was on that tab already.
    selectTab(next: VersionsTab) {
      if (tab.value === next) return false;
      tab.value = next;
      save();
      return true;
    },
    setTimelineOpen(next: boolean) {
      timelineOpen.value = next;
    },
  };
}
export type Panes = ReturnType<typeof createPanes>;
