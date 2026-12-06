import { el, button } from "./ui.js";

function sourceIds(segment) {
  const ids = new Set();
  for (const track of segment.tracks)
    for (const clip of track.clips)
      if (clip.sourceID && clip.sourceID !== "0") ids.add(clip.sourceID);
  return ids;
}

export function matchingCues(current, cues, resolve) {
  const sources = sourceIds(current);
  // A segment can appear under both Global Music and a specific named cue.
  const matches = new Map();
  for (const cue of cues) {
    for (const [index, id] of cue.choices.entries()) {
      if (id === current.id) continue;
      const previous = matches.get(id);
      if (previous && previous.cue.choices.length <= cue.choices.length) continue;
      const segment = resolve(id);
      if (!segment) continue;
      let shared = 0;
      for (const source of sourceIds(segment))
        if (sources.has(source)) shared++;
      if (shared) {
        const label = cue.choices.length > 1
          ? cue.name + " · Variation #" + (index + 1)
          : cue.name;
        matches.set(id, { cue, id, label, shared });
      }
    }
  }
  return [...matches.values()].sort((a, b) => b.shared - a.shared || a.label.localeCompare(b.label));
}

export function showOtherCues(current, cues, resolve, choose) {
  const dialog = el("dialog", "", "other-cues-dialog");
  const heading = el("h2", "Other cues");
  heading.id = "other-cues-title";
  dialog.setAttribute("aria-labelledby", heading.id);
  const list = el("div", "", "other-cues-list");
  for (const { cue, id, label } of matchingCues(current, cues, resolve)) {
    list.append(button(label, () => {
      dialog.close();
      choose(cue, id);
    }));
  }
  if (!list.childElementCount) list.append(el("p", "No other cues share audio with this variation."));
  dialog.append(heading, list, button("Close", () => dialog.close(), "ghost-btn"));
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
