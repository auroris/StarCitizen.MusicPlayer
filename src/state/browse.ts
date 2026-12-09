// The browse store: what the track list shows. The cues and the comparison's
// changes come from the catalog; the search text, the location group and
// "added only" from the listener. `visibleCues` is the list as shown, in
// order; `step` and `reveal` work on it, not on the page.
import { batch, computed, signal, type Signal } from "@preact/signals-core";
import type { LibraryCue } from "../catalog/library.ts";
import type { LibraryChanges } from "../catalog/index-snapshot.ts";
import { filterLibrary, regionFor, stepFrom } from "../catalog/library-filter.ts";

// `cues`: the catalog store's cues (createCatalog), or a signal of its own.
export function createBrowse({ cues = signal<LibraryCue[]>([]) }: { cues?: Signal<LibraryCue[]> } = {}) {
  const changes = signal<LibraryChanges>(new Map()),
    query = signal(""),
    region = signal(""),
    addedOnly = signal(false);
  const visibleCues = computed(() => filterLibrary(cues.value, {
    query: query.value, region: region.value, addedOnly: addedOnly.value, changes: changes.value,
  }));
  return {
    cues, changes, query, region, addedOnly, visibleCues,
    // The cue `step` rows from `selected` in the list as shown, or null.
    step: (selected: LibraryCue | null | undefined, step: number) => stepFrom(visibleCues.value, selected, step),
    // Makes `cue` seen: its location group, no search, every cue.
    reveal(cue: LibraryCue | null | undefined) {
      batch(() => {
        region.value = regionFor(cue);
        query.value = "";
        addedOnly.value = false;
      });
    },
  };
}
export type Browse = ReturnType<typeof createBrowse>;
