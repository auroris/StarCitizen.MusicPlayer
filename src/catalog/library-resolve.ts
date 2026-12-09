import type { GameSync } from "../audio/wwise.ts";
import type { ChoiceId } from "./library.ts";
import type { Catalog } from "../../types/catalog.d.ts";
import type { Draft, PlayableSegment } from "../../types/player.d.ts";
// Pure lookups over the Library catalog: what a choice id plays, the game
// situation that plays a segment, and the takes its tracks play. `catalog` is
// { cues, media, nodes, segments, settings } (settings: the game sync settings).
import { selectedTakes } from "../../public/mix-state.ts";
import { followSwitches } from "../audio/wwise.ts";
import { resolve as resolveMusic } from "../music-logic/model.ts";
import { impliedSync, switchPath } from "../music-logic/advisor.ts";

// A one-track segment over a single recording.
export function directPart(id: number | string, path: string, duration: number): PlayableSegment {
  return {
    id: typeof id === 'number' ? 'part:' + id : id,
    bank: '',
    markers: {},
    durationMs: duration * 1000,
    tracks: [
      {
        id: typeof id === 'number' ? id : 0,
        trackType: null,
        clips: [
          {
            sourceID: typeof id === 'number' ? id : 0,
            cacheID: 0,
            eventID: 0,
            audio: path,
            trackID: 0,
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
export function resolveChoice({ segments, media }: { segments: Map<ChoiceId, PlayableSegment>; media: Catalog['media'] }, id: ChoiceId) {
  const segment = segments.get(id);
  if (segment) return segment;
  if (typeof id === "string" && !/^part:\d+$/.test(id)) return null;
  const recordingId = typeof id === "number" ? id : Number(id.slice(5));
  const recording = media[recordingId];
  return recording ? directPart(recordingId, recording.audio, recording.durationSeconds) : null;
}

// The game situation that plays this segment, worked out from the switch
// values on the way down to it; null when no situation reaches it.
export function impliedFor({ nodes, segments, settings }: { nodes: Catalog['objects']; segments: Map<ChoiceId, PlayableSegment>; settings: Catalog['gameSync'] }, id: ChoiceId, from: GameSync) {
  if (!settings?.names || typeof id !== "number" || !segments.has(id) || !nodes[id]) return null;
  const next = impliedSync(id, nodes, from, settings),
    chain = switchPath(id, nodes),
    target = resolveMusic(chain[0], nodes, next, settings).target;
  return target != null && chain.includes(target) ? next : null;
}

// Switch tracks play the take the game state `sync` selects unless a mix pins one.
export function takesFor(
  { media, nodes, settings }: { nodes: Catalog['objects']; media: Catalog['media']; settings: Catalog['gameSync'] },
  sync: GameSync,
  base: PlayableSegment | null,
  mix: Draft,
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
