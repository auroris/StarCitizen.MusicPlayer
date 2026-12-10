// An entry's head: its number, name and path in the music, and its tags
// (fading out, layers heard, Open in Library).
import { layersLabel } from "../../../../view-model.ts";
import type { LiveStructure } from "../../../../../../../types/live.d.ts";
import { Button } from "../../../../../primitives/Button/Button.tsx";

export function EntryHead({ entry: e, index, onOpenInLibrary }: {
  entry: LiveStructure["entries"][number]; index: number; onOpenInLibrary(): void;
}) {
  const path = (e.path ?? []).join(" › ");
  return (
    <div class="live-entry-head">
      <span class="live-entry-num">{index + 1}</span>
      <h3 title={e.name}>{e.name}</h3>
      <span class="live-path" title={path}>{path}</span>
      <span class="live-tags">
        <span class="live-tag" hidden={!e.fading}>Fading out</span>
        <span class="live-layers">{layersLabel(e.layers)}</span>
        <Button size="tiny" hidden={!e.inLibrary} title="Open this piece in the Library, with the game state it had here"
          onClick={onOpenInLibrary}>Open in Library</Button>
      </span>
    </div>
  );
}
