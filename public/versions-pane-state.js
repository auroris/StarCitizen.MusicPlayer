// Whether the Versions pane is open and on which tab ("cue" or "shared"),
// remembered across launches in `prefs`.
export const PANE_OPEN_KEY = "sc-music-versions-open";
export const PANE_TAB_KEY = "sc-music-versions-tab";

export function versionsPaneState(prefs) {
  let open = prefs.get(PANE_OPEN_KEY) === "1",
    tab = "cue";
  const savedTab = prefs.get(PANE_TAB_KEY);
  if (savedTab === "cue" || savedTab === "shared") tab = savedTab;
  const save = () => {
    prefs.set(PANE_OPEN_KEY, open ? "1" : "0");
    prefs.set(PANE_TAB_KEY, tab);
  };
  return {
    get open() {
      return open;
    },
    get tab() {
      return tab;
    },
    // A tab's button: opens the pane on it, or closes the pane already on it.
    toggle(next) {
      if (open && tab === next) open = false;
      else {
        open = true;
        tab = next;
      }
      save();
    },
    // False when it was closed already.
    close() {
      if (!open) return false;
      open = false;
      save();
      return true;
    },
    // False when it was on that tab already.
    selectTab(next) {
      if (tab === next) return false;
      tab = next;
      save();
      return true;
    },
  };
}
