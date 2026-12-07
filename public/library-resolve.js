// Pure lookups over the Library catalog: what a choice id plays, the game
// situation that plays a segment, and the takes its tracks play. `catalog` is
// { cues, media, nodes, segments, settings } (settings: the game sync settings).
import { selectedTakes } from "./mix-state.js";
import { followSwitches } from "./wwise.js";
import { resolve as resolveMusic } from "./music-logic.js";
import { impliedSync, switchPath } from "./music-advisor.js";

// A one-track segment over a single recording.
export function directPart(id, path, duration) {
  return {
    id: "part:" + id,
    durationMs: duration * 1000,
    tracks: [
      {
        id,
        clips: [
          {
            sourceID: id,
            audio: path,
            trackID: "0",
            fPlayAt: 0,
            fBeginTrimOffset: 0,
            fEndTrimOffset: 0,
            fSrcDuration: duration * 1000,
          },
        ],
      },
    ],
  };
}

// The segment a choice id plays: an authored segment, else a "part:" recording.
export function resolveChoice({ segments, media }, id) {
  if (segments.has(id)) return segments.get(id);
  const i = id.replace(/^part:/, "");
  return media[i]
    ? directPart(i, media[i].audio, media[i].durationSeconds)
    : null;
}

// The game situation that plays this segment, worked out from the switch
// values on the way down to it; null when no situation reaches it.
export function impliedFor({ nodes, segments, settings }, id, from) {
  if (!settings?.names || !segments.has(id) || !nodes[id]) return null;
  const next = impliedSync(id, nodes, from, settings),
    chain = switchPath(id, nodes),
    target = resolveMusic(chain[0], nodes, next, settings).target;
  return chain.includes(target) ? next : null;
}

// Switch tracks play the take the game state `sync` selects unless a mix pins one.
export function takesFor(
  { media, nodes, settings },
  sync,
  base,
  mix,
  customTakes = mix?.custom,
) {
  return followSwitches(
    selectedTakes(base, media, mix, customTakes),
    base,
    nodes,
    sync,
    settings,
    customTakes ? mix?.takes : null,
  );
}
