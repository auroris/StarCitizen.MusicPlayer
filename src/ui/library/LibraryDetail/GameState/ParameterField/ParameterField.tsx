// A game parameter: its slider and value, titled with its default.
import { ParameterSlider } from "../../../../primitives/ParameterSlider/ParameterSlider.tsx";
import type { Rail } from "../../../../primitives/ParameterSlider/model.ts";

export function ParameterField({ name, label, title, read, onChange }: {
  name: string; label: string; title: string; read: () => Rail; onChange: (value: number | null) => void;
}) {
  return (
    <label class="choice" title={title}>
      {label}
      <ParameterSlider layout="library" name={name} read={read} onChange={onChange} />
    </label>
  );
}
