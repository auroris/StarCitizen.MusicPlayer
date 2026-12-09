import type { LibraryChanges } from "../../catalog/index-snapshot.ts";
import { $, clean, clock, el, status } from "../primitives/ui.ts";
import { SET_APART, type LibraryCue } from "../../catalog/library.ts";

// The cues by the name each row shows: case and accents aside, numbers in
// order (2 before 10). Sorted once for each list of cues; the catalog keeps its
// own order.
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const byName = new WeakMap<LibraryCue[], LibraryCue[]>();
function sortedByName(cues: LibraryCue[]) {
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

// Up and Down, wherever the focus is: select the track above or below the
// selected one in the list as shown (the first or last where none is), as a
// click on its row does, and bring it into view. The list does not wrap. A
// focused track row hands the focus on to the new one.
export function stepTrack(step: number) {
  const rows = [...$("#results")?.querySelectorAll("input") ?? []];
  if (!rows.length) return;
  const at = rows.findIndex((row) => row.checked);
  const next = rows[at < 0 ? (step > 0 ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, at + step))];
  if (next === rows[at]) return;
  const focused = rows.some(row => row === document.activeElement);
  next.checked = true;
  next.click();
  if (focused) next.focus();
  next.closest("label")?.scrollIntoView?.({ block: "nearest" });
}

export function selectLibraryCue(q: LibraryCue) {
  const radio = $<HTMLInputElement>(`#results input[value="${CSS.escape(String(q.id))}"]`);
  if (radio) radio.checked = true;
  else {
    const previous = $<HTMLInputElement>("#results input:checked");
    if (previous) previous.checked = false;
  }
}

// Per track list: the rows built so far, by cue, and what the last render
// showed. Typing in #search renders on every keystroke, so a row is built
// once and moved back in afterwards, and a render that would show the same
// rows the same way leaves the list alone.
type Choose = (cue: LibraryCue) => unknown;
interface ListState {
  rows: WeakMap<LibraryCue, ReturnType<typeof buildRow>>;
  shown: { found: LibraryCue[]; selected: LibraryCue | null; changes: LibraryChanges; choose: Choose; versions: number[] } | null;
}
const listState = new WeakMap<HTMLElement, ListState>();

function buildRow(q: LibraryCue, change?: { newCue: boolean; recordings: number[] }) {
  const b = el("label", "", "result");
  const radio = el("input");
  radio.type = "radio";
  radio.name = "library-track";
  radio.value = String(q.id);
  b.append(radio);
  b.title = q.name;
  const name = el("span", clean(q.name), "result-name");
  if (q.usedSeconds !== undefined) {
    b.classList.add("recording-result");
    const detail = String(q.id).slice(5) + " · " + q.usedSeconds.toFixed(2) + " s used of " + clock(Math.round(q.duration!));
    name.textContent = clean(q.name.slice(0, q.name.lastIndexOf(" · ")));
    name.append(el("small", detail));
    b.title = q.name + "\n" + detail;
  }
  b.append(name);
  const badges = el("span", "", "result-badges");
  if (change?.newCue) badges.append(el("span", "New cue", "badge"));
  if (change?.recordings.length) {
    const badge = el("span", "+" + change.recordings.length + " rec", "badge");
    badge.title = "New recordings: " + change.recordings.join(", ");
    badges.append(badge);
  }
  if (q.choices.length > 1) {
    const v = el("span", q.choices.length + "v", "badge");
    v.title = q.choices.length + " versions in this cue";
    badges.append(v);
  }
  if (badges.childNodes.length) b.append(badges);
  // What the row was built from: a cue given its versions later, or a new
  // comparison, builds it again.
  return { node: b, radio, change, versions: q.choices.length };
}

export function renderLibrary(cues: LibraryCue[], selected: LibraryCue | null, choose: Choose, changes: LibraryChanges = new Map(), addedOnly = false) {
  const found = filterLibrary(cues, {
    query: $<HTMLInputElement>("#search").value,
    region: $<HTMLSelectElement>("#region").value,
    addedOnly,
    changes,
  });
  const list = $("#results");
  let state = listState.get(list);
  if (!state) listState.set(list, (state = { rows: new WeakMap(), shown: null }));
  const shown = state.shown;
  if (
    shown && shown.choose === choose && shown.changes === changes && shown.selected === selected &&
    shown.found.length === found.length &&
    found.every((q, i) => shown.found[i] === q && shown.versions[i] === q.choices.length) &&
    list.childNodes.length === Math.max(1, found.length)
  ) {
    // A click may have checked a row the selection never moved to.
    for (const q of found) state.rows.get(q)!.radio.checked = selected === q;
    return;
  }
  $("#count").textContent = found.length.toLocaleString();
  const frag = document.createDocumentFragment();
  for (const q of found) {
    const change = changes.get(q.id);
    let row = state.rows.get(q);
    if (!row || row.change !== change || row.versions !== q.choices.length) {
      row = buildRow(q, change);
      state.rows.set(q, row);
    }
    row.radio.checked = selected === q;
    // click, not change: the caller decides what picking the picked track
    // again means.
    row.radio.onclick = () => Promise.resolve().then(() => choose(q)).catch(err => status(err.message));
    frag.append(row.node);
  }
  if (!found.length) frag.append(el("p", "No matching tracks.", "empty-msg"));
  state.shown = { found, selected, changes, choose, versions: found.map((q) => q.choices.length) };
  const scrollTop = list.scrollTop;
  list.replaceChildren(frag);
  list.scrollTop = scrollTop;
}
