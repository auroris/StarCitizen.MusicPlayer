// The switch between the Library and Music Logic. `onSwitch` is null until
// Music Logic can run, and the Music Logic option waits for it.
import { Segmented } from "../../../primitives/Segmented/Segmented.tsx";

const VIEWS = [
  ["library", "Library", "Browse the music library"],
  ["live", "Music Logic", "Play the music as the game would"],
] as const;
// The stylesheet shows the view whose radio is checked (#mode-live).
const IDS = { library: "mode-library", live: "mode-live" };

export function ViewSwitch({ live, onSwitch }: { live: boolean; onSwitch: ((live: boolean) => void) | null }) {
  return (
    <Segmented
      label="View" class="mode-switch" options={VIEWS} ids={IDS} value={live ? "live" : "library"}
      disabled={onSwitch ? [] : ["live"]} onPick={(view) => onSwitch?.(view === "live")}
    />
  );
}
