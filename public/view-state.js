// What a re-render would lose: the mixer desk's horizontal scroll inside
// `panel`, the scroll of `desk`, and a focused version/shared search box (with
// its selection) in `versionsPane`. Capture before replacing the nodes, then
// call restore() once the new ones are in place. Leave `desk` or
// `versionsPane`/`activeElement` out to skip those parts.
const SEARCH_CLASSES = ["var-search", "shared-search"];

export function captureViewState({ panel, desk = null, versionsPane = null, activeElement = null }) {
  const deskTop = desk?.scrollTop ?? 0;
  const mixLeft = panel?.querySelector(".mix-desk")?.scrollLeft ?? 0;
  const searchClass =
    SEARCH_CLASSES.find((c) => activeElement?.classList?.contains(c)) ?? null;
  const searchSel = searchClass
    ? [activeElement.selectionStart, activeElement.selectionEnd]
    : null;
  return {
    restore() {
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
