// The switch between the Library and Music Logic. `onSwitch` is null until
// Music Logic can run, and the Music Logic option waits for it.
import { Segmented } from "../../../primitives/Segmented/Segmented.tsx";
import * as styles from "./ViewSwitch.module.css";

const VIEWS = [
  ["library", "Library", "Browse the music library"],
  ["live", "Music Logic", "Play the music as the game would"],
] as const;

export function ViewSwitch({ live, onSwitch }: { live: boolean; onSwitch: ((live: boolean) => void) | null }) {
  return (
    <Segmented
      label="View" variant="mode" class={styles.root} options={VIEWS} value={live ? "live" : "library"}
      disabled={onSwitch ? [] : ["live"]} onPick={(view) => onSwitch?.(view === "live")}
    />
  );
}
