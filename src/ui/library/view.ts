import type { LibraryChanges } from "../../catalog/index-snapshot.ts";
import type { LibraryCue } from "../../catalog/library.ts";
import { $, clean, clock, el, status } from "../primitives/ui.ts";

// Brings the selected track's row into view, and gives it the focus when
// `focus` is set (a focused row hands the focus on to the next one).
export function showSelectedTrack({ focus = false } = {}) {
  const row = $<HTMLInputElement>("#results input:checked");
  if (!row) return;
  if (focus) row.focus();
  row.closest("label")?.scrollIntoView?.({ block: "nearest" });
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

// Shows `found` (the cues the browse store lets through, in order) in the
// track list, `selected` checked; picking a row calls `choose(cue)`.
export function renderLibrary(found: LibraryCue[], selected: LibraryCue | null, choose: Choose, changes: LibraryChanges = new Map()) {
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
