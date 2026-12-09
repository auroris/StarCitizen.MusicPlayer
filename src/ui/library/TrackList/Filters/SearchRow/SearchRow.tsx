// The search box, and the button that folds the track list away.
export function SearchRow({ query, onQuery, onCollapse }: { query: string; onQuery: (text: string) => void; onCollapse: () => void }) {
  return (
    <div class="sidebar-search-row">
      <input type="search" id="search" aria-label="Search tracks" placeholder="Search tracks…" value={query}
        onInput={(event) => onQuery(event.currentTarget.value)} />
      <button type="button" class="icon-btn" title="Collapse track list (Ctrl+B)" aria-label="Collapse track list" onClick={onCollapse}>◂</button>
    </div>
  );
}
