import { availableTakes } from "./mix-state.js";
import { el, button } from "./ui.js";
import { timing } from "./engine.js";
import { openDownload } from "./downloads.js";
export function attachLayer(
  panel,
  t,
  index,
  { media, variants, segment, name, loop, listen },
) {
  const row = el("div", "", "track");
  row.append(el("strong", "Layer " + (index + 1) + " · " + t.id));
  panel.append(row);
  const subs = availableTakes(t, media);
  const lane = el("div", "", "lane");
  panel.append(lane);
  for (const c of t.clips.filter(
    (c) => c.trackID === (variants[t.id] ?? subs[0]),
  )) {
    const tm = timing(c),
      bar = el("span", "", "clip");
    bar.style.left = (100000 * tm.at) / segment.durationMs + "%";
    bar.style.width = (100000 * tm.length) / segment.durationMs + "%";
    lane.append(bar);
    const info = media[c.sourceID];
    if (info?.loopingInfo)
      panel.append(button("Loop " + c.sourceID, () => loop(c.sourceID)));
    const path = c.audio || info?.audio;
    if (path)
      panel.append(
        button("Download part", () =>
          openDownload({
            name: name + " - " + c.sourceID,
            path,
            channels: info?.channels,
          }),
        ),
        button("▷ " + c.sourceID + " · " + tm.at.toFixed(2) + "s", () =>
          listen(path),
        ),
      );
  }
}
