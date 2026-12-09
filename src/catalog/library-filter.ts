// Which of the Library's cues the track list shows, and in what order: the
// location groups, the search, and "added only" against a comparison.
import type { LibraryChanges } from "./index-snapshot.ts";
import { SET_APART, type LibraryCue } from "./library.ts";
import { clean } from "./display-name.ts";

// The cues by the name each row shows: case and accents aside, numbers in
// order (2 before 10). Sorted once for each list of cues; the catalog keeps its
// own order.
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const byName = new WeakMap<LibraryCue[], LibraryCue[]>();
export function sortedByName(cues: LibraryCue[]) {
  let sorted = byName.get(cues);
  if (!sorted) {
    const shown = new Map(cues.map((q) => [q, clean(q.name)]));
    sorted = [...cues].sort((a, b) => collator.compare(shown.get(a)!, shown.get(b)!));
    byName.set(cues, sorted);
  }
  return sorted;
}

// The location group to pick so a cue can be seen: "All locations" leaves
// out Other music and Ambience.
export const regionFor = (q?: LibraryCue | null) => SET_APART.find((group) => q?.locations.has(group)) ?? "";

// The heading over the groups "All locations" leaves out, and its value in
// the location list: picked, it shows every one of them.
export const EXTRAS = "Extras";
export const EXTRAS_VALUE = "*extras";

// The location list's options, as { label, value, disabled }: "All locations"
// over the places, then a rule, then "Extras" over the groups set apart.
// The groups under each heading are indented, and listed by name.
export function regionOptions(cues: LibraryCue[]) {
  const found = new Set(cues.flatMap((q) => [...q.locations]));
  const indent = (group: string) => ({ label: "\u2003" + group, value: group, disabled: false });
  const places = [...found].filter((group) => !SET_APART.includes(group)).sort();
  const extras = SET_APART.filter((group) => found.has(group)).sort();
  const options = [{ label: "All locations", value: "", disabled: false }, ...places.map(indent)];
  if (extras.length)
    options.push(
      { label: "\u2500".repeat(12), value: "-", disabled: true },
      { label: EXTRAS, value: EXTRAS_VALUE, disabled: false },
      ...extras.map(indent),
    );
  return options;
}

// Whether a cue is seen in the region picked: "" is all locations (the
// groups set apart aside), EXTRAS_VALUE every group set apart.
const inRegion = (q: LibraryCue, region: string) =>
  region === EXTRAS_VALUE ? SET_APART.some((group) => q.locations.has(group))
  : region ? q.locations.has(region)
  : !SET_APART.some((group) => q.locations.has(group));

// The cues the track list shows, by name: only added/changed ones when asked,
// in the region picked, whose name or locations contain the search text.
export function filterLibrary(cues: LibraryCue[], { query = "", region = "", addedOnly = false, changes = new Map() }: { query?: string; region?: string; addedOnly?: boolean; changes?: LibraryChanges } = {}) {
  const input = String(query).trim().toLowerCase();
  return sortedByName(cues).filter(
    (q) =>
      (!addedOnly || changes.has(q.id)) &&
      inRegion(q, region) &&
      (!input ||
        (q.name + " " + [...q.locations].join(" "))
          .toLowerCase()
          .includes(input)),
  );
}

// The cue `step` rows above or below `selected` in `shown` (the list as the
// track list shows it): the first or last where `selected` is not shown,
// null where the list does not go further (it does not wrap).
export function stepFrom(shown: LibraryCue[], selected: LibraryCue | null | undefined, step: number) {
  if (!shown.length) return null;
  const at = selected ? shown.indexOf(selected) : -1;
  if (at < 0) return shown[step > 0 ? 0 : shown.length - 1];
  const next = shown[Math.min(shown.length - 1, Math.max(0, at + step))];
  return next === selected ? null : next;
}
