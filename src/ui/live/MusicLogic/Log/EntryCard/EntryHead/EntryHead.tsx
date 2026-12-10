// An entry's head: its number, name and path in the music, and its tags
// (fading out, layers heard, Open in Library).
import { layersLabel } from "../../../../view-model.ts";
import type { LiveStructure } from "../../../../../../../types/live.d.ts";
import { Button } from "../../../../../primitives/Button/Button.tsx";
import * as styles from "./EntryHead.module.css";

export function EntryHead({ entry: e, index, onOpenInLibrary }: {
  entry: LiveStructure["entries"][number]; index: number; onOpenInLibrary(): void;
}) {
  const path = (e.path ?? []).join(" › ");
  return (
    <div class={styles.root}>
      <span class={styles.number} data-current={e.state === "current" ? "" : undefined}>{index + 1}</span>
      <h3 title={e.name}>{e.name}</h3>
      <span class={styles.path} title={path}>{path}</span>
      <span class={styles.tags}>
        <span class={styles.tag} hidden={!e.fading}>Fading out</span>
        <span class={styles.layers}>{layersLabel(e.layers)}</span>
        <Button size="tiny" hidden={!e.inLibrary} title="Open this piece in the Library, with the game state it had here"
          onClick={onOpenInLibrary}>Open in Library</Button>
      </span>
    </div>
  );
}
