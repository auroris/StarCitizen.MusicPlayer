// The change of game input picked for what follows an entry, if any.
import type { LiveOption, LiveStructure } from "../../../../../../../types/live.d.ts";
import { pickedLabel } from "../../../../view-model.ts";

export function Picked({ entry, picked }: { entry: LiveStructure["entries"][number]; picked: LiveOption | null }) {
  return (
    <span class={"live-picked" + (entry.waiting ? " waiting" : "")} hidden={!picked}
      title={picked ? picked.label + (picked.detail ? " — " + picked.detail : "") : ""}>
      {pickedLabel(entry, picked)}
    </span>
  );
}
