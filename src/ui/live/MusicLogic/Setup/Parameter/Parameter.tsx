// A game parameter under Game Inputs: its name, value and slider, which
// moves with the level the music hears (`read()`, on each frame).
import type { Rail } from "../../../../primitives/ParameterSlider/model.ts";
import { ParameterSlider } from "../../../../primitives/ParameterSlider/ParameterSlider.tsx";
import * as styles from "./Parameter.module.css";

export function Parameter({ name, waiting, would, gone, read, onChange }: {
  name: string; waiting: boolean; would: string; gone: boolean; read(): Rail; onChange(value: number | null, gesture?: object): void;
}) {
  return (
    <label class={[styles.root, styles.parameter].join(" ")} data-would-set={would ? "" : undefined} data-waiting={waiting ? "" : undefined} data-gone={gone ? "" : undefined} title={name + " · double-click for the default"}>
      <span class={styles.name} data-would={would}>
        <span>{name}</span>
      </span>
      <ParameterSlider layout="live" waiting={waiting} name={name} read={read} onChange={onChange} />
    </label>
  );
}
