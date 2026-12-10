// A mixer strip, a layer's or the master's: its head (name, alternate
// takes), the fader and meters, the level readout, and a layer's R, Mute and
// Solo; the master has the clip light instead. `read()` gives a layer's
// applied level on each frame.
import type { MeterKey } from "../../actions.ts";
import { useGainFader } from "../../../../primitives/GainFader/GainFader.tsx";
import type { StripModel } from "../model.ts";
import { TakeSelect } from "./TakeSelect/TakeSelect.tsx";
import { ReleaseButton } from "./ReleaseButton/ReleaseButton.tsx";
import { StripButtons } from "./StripButtons/StripButtons.tsx";
import { ClipLight } from "./ClipLight/ClipLight.tsx";
import { Meters } from "./Meters/Meters.tsx";
import * as styles from "./MixerStrip.module.css";

interface Props {
  strip: StripModel;
  custom: boolean;
  read?: () => { db: number; manual: boolean; setting: number };
  peak: (key: MeterKey) => number;
  onLevel: (db: number) => void;
  onRelease: () => void;
  onTake: (take: number) => void;
  onMute: () => void;
  onSolo: () => void;
}

export function MixerStrip({ strip, custom, read, peak, onLevel, onRelease, onTake, onMute, onSolo }: Props) {
  const { label, id, base } = strip, master = id === null;
  const fader = useGainFader({
    label, vertical: true, level: strip.level, base, resettable: custom || master, onLevel, read,
    onReset: master ? onRelease : () => onLevel(base),
  });
  const keys: MeterKey[] = master ? ["left", "right"] : [id];
  return (
    <div role="group" aria-label={label + " mixer strip"} class={styles.root}
      data-muted={strip.muted ? "" : undefined} data-solo={strip.solo ? "" : undefined} data-master={master ? "" : undefined}>
      <div class={styles.head}>
        <strong title={master ? "Master output" : label + " · " + id}>{label}</strong>
        {!master && strip.takes.length > 1 && <TakeSelect label={label} takes={strip.takes} active={strip.activeTake ?? strip.takes[0]} onTake={onTake} />}
      </div>
      <div class={styles.faderBay}>
        {fader.slider}
        <Meters label={label} keys={keys} peak={peak} />
      </div>
      {fader.readout}
      {master
        ? <ClipLight clipped={() => keys.some((key) => peak(key) >= 1)} />
        : (
          <>
            <ReleaseButton label={label} shown={strip.manual} onRelease={onRelease} />
            <StripButtons label={label} muted={strip.muted} solo={strip.solo} onMute={onMute} onSolo={onSolo} />
          </>
        )}
    </div>
  );
}
