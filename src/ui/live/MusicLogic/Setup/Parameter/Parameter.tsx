// A game parameter under Game Inputs: its name, value and slider, which
// moves with the level the music hears (`read()`, on each frame).
import type { Rail } from "../../../../primitives/ParameterSlider/model.ts";
import { ParameterSlider } from "../../../../primitives/ParameterSlider/ParameterSlider.tsx";

export function Parameter({ name, waiting, would, gone, read, onChange }: {
  name: string; waiting: boolean; would: string; gone: boolean; read(): Rail; onChange(value: number | null, gesture?: object): void;
}) {
  const cls = ["live-cond live-param", waiting && "waiting", would && "would-set", gone && "gone"].filter(Boolean).join(" ");
  return (
    <label class={cls} data-waiting={waiting ? "" : undefined} data-gone={gone ? "" : undefined} title={name + " · double-click for the default"}>
      <span class="live-cond-name" data-would={would}>
        <span>{name}</span>
      </span>
      <ParameterSlider name={name} read={read} onChange={onChange} />
    </label>
  );
}
