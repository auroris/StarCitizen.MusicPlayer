import type { Selection, PlayerCatalog } from "../../types/library-ui.d.ts";
import type { Player } from "../audio/engine.ts";
import type { Mix } from "../../types/player.d.ts";
import { hostSync } from "../music-logic/session/sync.ts";

// What the Library's download button hands the export dialog for the
// selection: the recording itself where the version plays one unmixed, else
// the segment with the takes, mix and game state playing now (the state
// shifted so the export starts at its time 0). Null when there is nothing
// with audio to download.
export function selectionDownload({ selection, media, nodes, player, mix }: { selection: Selection; media: PlayerCatalog["media"]; nodes: PlayerCatalog["nodes"]; player: Player; mix: Mix }) {
  if (!selection.selected) return null;
  const part = typeof selection.segment?.id === "string" && selection.segment.id.startsWith("part:")
    ? media[Number(selection.segment.id.slice(5))]
    : null;
  const rawPath = selection.draft.custom ? null : selection.selected.audio || part?.audio;
  if (!rawPath && !selection.segment) return null;
  const exportTime = player.ctx?.currentTime ?? 0;
  return {
    name:
      selection.selected.name +
        (selection.choices.length > 1
          ? " - Variation " + ((selection.segment ? selection.choices.indexOf(selection.segment.id) : -1) + 1)
          : ""),
    path: rawPath,
    channels: rawPath ? part?.channels : undefined,
    segment: selection.segment,
    media,
    nodes,
    variants: { ...selection.variants },
    mix: structuredClone(mix),
    settings: player.settings,
    sync: structuredClone(hostSync(player.sync, -exportTime)),
    audio: player.audio,
  };
}
