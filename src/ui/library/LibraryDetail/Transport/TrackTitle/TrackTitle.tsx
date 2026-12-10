// The track's name and the places it plays, after the button that shows the
// track list again (drawn only while the list is folded away).
import { Kicker } from "../../../../primitives/Kicker/Kicker.tsx";
import { Button } from "../../../../primitives/Button/Button.tsx";

export function TrackTitle({ name, locations, onShowTracks }: { name: string; locations: ReadonlySet<string>; onShowTracks?: () => void }) {
  return (
    <div class="track-title">
      {onShowTracks && (
        <Button variant="ghost" class="sidebar-restore-btn" title="Show track list (Ctrl+B)" onClick={onShowTracks}>▸ Tracks</Button>
      )}
      <h2 title={name}>{name}</h2>
      {locations.size > 0 && <Kicker text={[...locations].join(" · ")} />}
    </div>
  );
}
