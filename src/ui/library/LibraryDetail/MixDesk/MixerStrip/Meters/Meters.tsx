// A strip's meters: one per layer, two (left and right) for the master.
import type { MeterKey } from "../../../actions.ts";
import { LevelMeter } from "../../../../../primitives/LevelMeter/LevelMeter.tsx";
import * as styles from "./Meters.module.css";

export function Meters({ label, keys, peak }: { label: string; keys: MeterKey[]; peak: (key: MeterKey) => number }) {
  return (
    <div class={styles.root}>
      {keys.map((key) => <LevelMeter key={key} label={label + " level " + key} peak={() => peak(key)} />)}
    </div>
  );
}
