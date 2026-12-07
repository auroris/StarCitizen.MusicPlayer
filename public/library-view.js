import { $, clean, clock, el, status } from "./ui.js";
import { savedCounts } from "./variation-state.js";

export { savedCounts };

// The cues the track list shows: only added/changed ones when asked, in the
// region picked, whose name or locations contain the search text.
export function filterLibrary(cues, { query = "", region = "", addedOnly = false, changes = new Map() } = {}) {
  const input = String(query).trim().toLowerCase();
  return cues.filter(
    (q) =>
      (!addedOnly || changes.has(q.id)) &&
      (!region || q.locations.has(region)) &&
      (!input ||
        (q.name + " " + [...q.locations].join(" "))
          .toLowerCase()
          .includes(input)),
  );
}

export function selectLibraryCue(q) {
  const radio = $(`#results input[value="${CSS.escape(String(q.id))}"]`);
  if (radio) radio.checked = true;
  else {
    const previous = $("#results input:checked");
    if (previous) previous.checked = false;
  }
}

export function renderLibrary(cues, selected, choose, records = [], changes = new Map(), addedOnly = false) {
  const savedByCue = savedCounts(records);
  const found = filterLibrary(cues, {
    query: $("#search").value,
    region: $("#region").value,
    addedOnly,
    changes,
  });
  $("#count").textContent = found.length.toLocaleString();
  const frag = document.createDocumentFragment();
  for (const q of found) {
    const b = el("label", "", "result");
    const radio = el("input");
    radio.type = "radio";
    radio.name = "library-track";
    radio.value = q.id;
    radio.checked = selected === q;
    // click, not change: clicking the selected track again restarts it.
    radio.onclick = () => Promise.resolve().then(() => choose(q)).catch(err => status(err.message));
    b.append(radio);
    b.title = q.name;
    const name = el("span", clean(q.name), "result-name");
    if (q.usedSeconds !== undefined) {
      b.classList.add("recording-result");
      const detail = q.id.slice(5) + " · " + q.usedSeconds.toFixed(2) + " s used of " + clock(Math.round(q.duration));
      name.textContent = clean(q.name.slice(0, q.name.lastIndexOf(" · ")));
      name.append(el("small", detail));
      b.title = q.name + "\n" + detail;
    }
    b.append(name);
    const badges = el("span", "", "result-badges");
    const change = changes.get(q.id);
    if (change?.newCue) badges.append(el("span", "New cue", "badge"));
    if (change?.recordings.length) {
      const badge = el("span", "+" + change.recordings.length + " rec", "badge");
      badge.title = "New recordings: " + change.recordings.join(", ");
      badges.append(badge);
    }
    const saved = savedByCue.get(q.id) || 0;
    if (saved) {
      const s = el("span", "★" + saved, "badge saved");
      s.title = saved + " saved mix(es)";
      badges.append(s);
    }
    if (q.choices.length > 1) {
      const v = el("span", q.choices.length + "v", "badge");
      v.title = q.choices.length + " versions in this cue";
      badges.append(v);
    }
    if (badges.childNodes.length) b.append(badges);
    frag.append(b);
  }
  if (!found.length) frag.append(el("p", "No matching tracks.", "empty-msg"));
  const list = $("#results");
  const scrollTop = list.scrollTop;
  list.replaceChildren(frag);
  list.scrollTop = scrollTop;
}
