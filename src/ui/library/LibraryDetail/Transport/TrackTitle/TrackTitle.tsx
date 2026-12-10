// The track's name and the places it plays, after the button that shows the
// track list again (drawn only while the list is folded away).
import { Kicker } from "../../../../primitives/Kicker/Kicker.tsx";
import { Button } from "../../../../primitives/Button/Button.tsx";
import * as styles from "./TrackTitle.module.css";

export function TrackTitle({ name, title, context, sidebarCollapsed, onShowTracks }: { name: string; title?: string; context?: string; sidebarCollapsed?: boolean; onShowTracks?: () => void }) {
  return (
    <div class={styles.root}>
      {onShowTracks && (
        <Button variant="ghost" class={styles.restore} hidden={!sidebarCollapsed} title="Show track list (Ctrl+B)" onClick={onShowTracks}>▸ Tracks</Button>
      )}
      <h2 title={title ?? name}>{name}</h2>
      {context != null && <Kicker text={context} />}
    </div>
  );
}
