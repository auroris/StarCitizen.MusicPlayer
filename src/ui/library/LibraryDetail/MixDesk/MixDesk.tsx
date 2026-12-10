// The mixer desk: a strip per layer and the master. `actions` are the
// library store's mix edits; `readLayer(id)` a layer's applied level now.
import type { MeterKey } from "../actions.ts";
import type { StripModel } from "./model.ts";
import { MixerStrip } from "./MixerStrip/MixerStrip.tsx";
import * as styles from "./MixDesk.module.css";

interface Props {
  strips: StripModel[];
  custom: boolean;
  readLayer: (id: number) => { db: number; manual: boolean; setting: number };
  peak: (key: MeterKey) => number;
  actions: {
    level(id: number | null, db: number): void;
    release(id: number | null): void;
    take(id: number, take: number): void;
    mute(id: number): void;
    solo(id: number): void;
  };
  /** Draws the levels again after a fader moved. */
  onMoved: () => void;
}

export function MixDesk({ strips, custom, readLayer, peak, actions, onMoved }: Props) {
  return (
    <div class={styles.root}>
      {strips.map((strip) => {
        const { id } = strip;
        return (
          <MixerStrip key={id ?? "master"} strip={strip} custom={custom} peak={peak}
            read={id === null ? undefined : () => readLayer(id)}
            onLevel={(db) => { actions.level(id, db); onMoved(); }}
            onRelease={() => { actions.release(id); onMoved(); }}
            onTake={(take) => id !== null && actions.take(id, take)}
            onMute={() => id !== null && actions.mute(id)}
            onSolo={() => id !== null && actions.solo(id)} />
        );
      })}
    </div>
  );
}
