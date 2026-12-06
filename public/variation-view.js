import { availableTakes } from "./mix-state.js";
import { button, select, clock, $, status } from "./ui.js";
export function renderLayerChoices(
  panel,
  { segment, draft, media, variants, onReassign, onTake },
) {
  const ids = new Set(segment.tracks.map((t) => t.id));
  const missing = [
    ...new Set([
      ...(draft.sourceTracks || []),
      ...Object.keys(draft.levels),
      ...Object.keys(draft.takes),
      ...draft.mutes,
    ]),
  ].filter((id) => !ids.has(id));
  for (const id of missing)
    panel.append(
      select(
        "Missing layer " + id,
        [
          ["", "Assign edits to a layer"],
          ...segment.tracks.map((t, i) => [t.id, "Layer " + (i + 1)]),
        ],
        "",
        (dest) => {
          if (!dest) return;
          onReassign(id, dest);
        },
      ),
    );
  segment.tracks.forEach((track, index) => {
    const subs = availableTakes(track, media);
    if (track.id in draft.takes && !subs.includes(draft.takes[track.id])) {
      panel.append(
        button("Repair missing take on layer " + (index + 1), () => {
          onTake(track.id);
        }),
      );
    }
    if (subs.length < 2) return;
    panel.append(
      select(
        segment.tracks.length > 1
          ? "Layer " + (index + 1) + " variation"
          : "Take",
        subs.map((id, i) => [id, "Take " + (i + 1)]),
        variants[track.id] ?? subs[0],
        (id) => onTake(track.id, id),
      ),
    );
  });
}

export function renderVariationSelector(
  panel,
  choices,
  segment,
  resolve,
  changeVariation,
  disabled,
) {
  if (choices.length < 2) return;
  const selector = select(
    "Variation",
    choices.map((id, i) => [
      id,
      "Variation " + (i + 1) + " · " + clock(resolve(id).durationMs / 1000),
    ]),
    segment.id,
    changeVariation,
  );
  const shuffle = button("Shuffle variations", () =>
    changeVariation(
      choices[
        (choices.indexOf(segment.id) +
          1 +
          Math.floor(Math.random() * (choices.length - 1))) %
          choices.length
      ],
    ),
  );
  selector.querySelector("select").disabled = shuffle.disabled = disabled;
  panel.append(selector, shuffle);
}

export function openSaveVariation({ initialName, isCurrent, lookup, save }) {
  const dialog = $("#save-mix"),
    input = dialog.querySelector("input");
  input.value = initialName;
  input.setCustomValidity("");
  dialog.showModal();
  input.focus();
  dialog.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return;
    if (!isCurrent()) {
      dialog.close();
      return;
    }
    const existing = lookup(name);
    if (existing && existing.name !== initialName) {
      input.setCustomValidity(
        "Choose another name or open the existing variation to update it.",
      );
      input.reportValidity();
      input.oninput = () => input.setCustomValidity("");
      return;
    }
    try {
      await save(name, existing);
      dialog.close();
    } catch (err) {
      status(err.message);
      dialog.close();
    }
  };
}
