import { availableTakes } from "./mix-state.js";
import { el, button } from "./ui.js";
import { timing } from "./engine.js";
import { openDownload } from "./downloads.js";

export function renderTimeline({
  audioAvailable = true,
  segment,
  media,
  variants,
  name,
  position,
  open,
  onToggleOpen,
  onSeek,
  listen,
  loop,
}) {
  const section = el("div", "", "timeline-section");
  const head = el("div", "", "timeline-head");
  const toggleBtn = button(
    (open ? "▾ " : "▸ ") + `Timeline & Clips (${segment.tracks.length} layers)`,
    () => onToggleOpen(!open),
    "timeline-toggle",
  );
  toggleBtn.setAttribute("aria-expanded", String(open));
  head.append(toggleBtn);
  section.append(head);

  if (!open) return section;

  const durationMs = segment.durationMs || 1;
  const grid = el("div", "", "timeline-grid");

  segment.tracks.forEach((t, index) => {
    const row = el("div", "", "tl-row");
    const label = el("span", "L" + (index + 1), "tl-label");
    label.title = `Layer ${index + 1} · Track ${t.id}`;

    const subs = availableTakes(t, media);
    const activeClips = t.clips.filter(
      (c) => c.trackID === (variants[t.id] ?? subs[0]),
    );

    const lane = el("div", "", "lane");
    lane.title = "Click to seek";
    lane.onclick = (e) => {
      const rect = lane.getBoundingClientRect();
      if (!rect.width) return;
      const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      onSeek((frac * durationMs) / 1000);
    };

    const playhead = el("span", "", "playhead");
    playhead.style.left = Math.min(100, (100000 * position) / durationMs) + "%";
    lane.append(playhead);

    const actions = el("div", "", "tl-actions");
    const seenSources = new Set();

    for (const c of activeClips) {
      const tm = timing(c);
      const bar = el("span", "", "clip");
      bar.style.left = (100000 * tm.at) / durationMs + "%";
      bar.style.width = Math.max(0.5, (100000 * tm.length) / durationMs) + "%";
      bar.title = `Clip ${c.sourceID} · ${tm.at.toFixed(2)}s (${tm.length.toFixed(2)}s)`;
      lane.append(bar);

      if (seenSources.has(c.sourceID)) continue;
      seenSources.add(c.sourceID);
      const info = media[c.sourceID];
      const path = c.audio || info?.audio;
      if (path && audioAvailable) {
        const playPart = button("▷", () => listen(path), "tiny-btn");
        playPart.title = `Audition ${c.sourceID}`;
        playPart.setAttribute("aria-label", `Audition ${c.sourceID}`);
        actions.append(playPart);

        if (info?.loopingInfo) {
          const loopPart = button("↻", () => loop(c.sourceID), "tiny-btn");
          loopPart.title = `Loop embedded region (${c.sourceID})`;
          loopPart.setAttribute("aria-label", `Loop ${c.sourceID}`);
          actions.append(loopPart);
        }

        const dlPart = button(
          "↓",
          () =>
            openDownload({
              name: name + " - " + c.sourceID,
              path,
              channels: info?.channels,
            }),
          "tiny-btn",
        );
        dlPart.title = `Download ${c.sourceID}`;
        dlPart.setAttribute("aria-label", `Download ${c.sourceID}`);
        actions.append(dlPart);
      }
    }

    row.append(label, lane, actions);
    grid.append(row);
  });

  section.append(grid);
  return section;
}
