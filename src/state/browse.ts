// The browse store: what the track list shows. The cues come from the
// catalog, the comparison (its changes and what it is with) from Manage
// versions; the search text, the location group and
// "added only" from the listener. `visibleCues` is the list as shown, in
// order; `step` and `reveal` work on it, not on the page.
import { batch, computed, signal, type Signal } from "@preact/signals-core";
import type { LibraryCue } from "../catalog/library.ts";
import type { LibraryChanges } from "../catalog/index-snapshot.ts";
import { filterLibrary, regionFor, sortedByName, stepFrom } from "../catalog/library-filter.ts";

// `cues`: the catalog store's cues (createCatalog), or a signal of its own.
export function createBrowse({ cues = signal<LibraryCue[]>([]) }: { cues?: Signal<LibraryCue[]> } = {}) {
  const changes = signal<LibraryChanges>(new Map()),
    comparison = signal(""),
    query = signal(""),
    region = signal(""),
    addedOnly = signal(false),
    // Asked of the track list: bring the selected row into view, and give it
    // the focus where `focus` is set. The list clears it once done.
    showRequest = signal<{ focus: boolean } | null>(null);
  // Every cue, in the list's order; `visibleCues` is the part of it shown.
  const sortedCues = computed(() => sortedByName(cues.value));
  const visibleCues = computed(() => filterLibrary(cues.value, {
    query: query.value, region: region.value, addedOnly: addedOnly.value, changes: changes.value,
  }));
  return {
    cues, sortedCues, changes, comparison, query, region, addedOnly, visibleCues, showRequest,
    showSelected({ focus = false } = {}) {
      showRequest.value = { focus };
    },
    // A comparison with the index `label` names, whose `changes` mark the
    // list; null changes end it, and "added only" with it.
    compare(next: LibraryChanges | null, label = "") {
      batch(() => {
        changes.value = next ?? new Map();
        comparison.value = next ? label : "";
        if (!next) addedOnly.value = false;
      });
    },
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
