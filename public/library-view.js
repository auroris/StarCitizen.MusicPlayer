import { $, button, clean, el } from "./ui.js";

export function renderLibrary(cues, selected, choose, records = [], changes = new Map(), addedOnly = false) {
  const input = $("#search").value.trim().toLowerCase(),
    r = $("#region").value;
  const savedByCue = new Map();
  for (const rec of records) {
    savedByCue.set(rec.cue, (savedByCue.get(rec.cue) || 0) + 1);
  }
  const found = cues.filter(
    (q) =>
      (!addedOnly || changes.has(q.id)) &&
      (!r || q.locations.has(r)) &&
      (!input ||
        (q.name + " " + [...q.locations].join(" "))
          .toLowerCase()
          .includes(input)),
  );
  $("#count").textContent = found.length.toLocaleString();
  const frag = document.createDocumentFragment();
  for (const q of found) {
    const b = button(
      "",
      () => choose(q),
      "result" + (selected === q ? " active" : ""),
    );
    b.title = q.name;
    b.append(el("span", clean(q.name), "result-name"));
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
