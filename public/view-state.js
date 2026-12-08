// What a re-render would lose: the mixer desk's horizontal scroll inside
// `panel`, the scroll of `desk`, a focused version/shared search box (with
// its selection) in `versionsPane`, and a focused control in `panel`. Capture
// before replacing the nodes, then call restore() once the new ones are in
// place. Leave `desk` or `versionsPane`/`activeElement` out to skip those parts.
const SEARCH_CLASSES = ["var-search", "shared-search"];
// A control in the panel is known by its place among these: a rebuild keeps
// the same controls in the same order (a Play that became Pause, a version
// pill that became the selected one), but not their class or text.
const FOCUSABLE = "button, select, input, textarea, summary, a[href], [tabindex]";
const controlsIn = (panel) => [...(panel?.querySelectorAll(FOCUSABLE) ?? [])];

export function captureViewState({ panel, desk = null, versionsPane = null, activeElement = null }) {
  const deskTop = desk?.scrollTop ?? 0;
  const mixLeft = panel?.querySelector(".mix-desk")?.scrollLeft ?? 0;
  const searchClass =
    SEARCH_CLASSES.find((c) => activeElement?.classList?.contains(c)) ?? null;
  const searchSel = searchClass
    ? [activeElement.selectionStart, activeElement.selectionEnd]
    : null;
  const inPanel = activeElement && activeElement !== panel && panel?.contains(activeElement);
  const focusAt = inPanel ? controlsIn(panel).indexOf(activeElement) : -1;
  const focusTag = activeElement?.tagName;
  return {
    restore() {
      // Only focus the rebuild dropped (now on <body> or a removed node) comes
      // back; focus that has since moved elsewhere stays there.
      const now = document.activeElement;
      if (focusAt >= 0 && (!now || now === document.body || !document.body.contains(now))) {
        const next = controlsIn(panel)[focusAt];
        if (next?.tagName === focusTag) next.focus({ preventScroll: true });
      }
      const nextMix = panel?.querySelector(".mix-desk");
      if (nextMix && mixLeft) {
        void nextMix.offsetWidth;
        nextMix.scrollLeft = mixLeft;
      }
      if (desk && deskTop) {
        void desk.offsetHeight;
        desk.scrollTop = deskTop;
      }
      if (searchSel && searchClass) {
        const nextSearch = versionsPane?.querySelector("." + searchClass);
        if (nextSearch) {
          nextSearch.focus();
          nextSearch.setSelectionRange(searchSel[0], searchSel[1]);
        }
      }
    },
  };
}
