import { $, button, clean, el } from "./ui.js";
export function renderLibrary(cues, selected, limit, choose, showMore) {
  const input = $("#search").value.trim().toLowerCase(),
    r = $("#region").value;
  const found = cues.filter(
    (q) =>
      (!r || q.locations.has(r)) &&
      (!input ||
        (q.name + " " + [...q.locations].join(" "))
          .toLowerCase()
          .includes(input)),
  );
  $("#count").textContent = found.length.toLocaleString() + " cues";
  $("#results").replaceChildren(
    ...found.slice(0, limit).map((q) => {
      const b = button(
        clean(q.name),
        () => choose(q),
        "result" + (selected === q ? " active" : ""),
      );
      b.title = q.name;
      return b;
    }),
  );
  if (limit < found.length) $("#results").append(button("Show more", showMore));
  if (!found.length) $("#results").append(el("p", "No matching entries."));
}
