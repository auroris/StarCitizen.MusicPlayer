import { show, record } from "../../testing/page.tsx";
import { ParameterSlider } from "./ParameterSlider.tsx";
import type { Rail } from "./model.ts";

declare global { interface Window { rail: Rail; gestures: object[] } }
window.rail = { min: 0, max: 1, initial: 0.5, value: 0.2 };
window.gestures = [];
const changed = record("change");
show(
  <div role="group" aria-label="Parameters" style="display: flex; gap: 8px; width: 400px">
    <ParameterSlider name="Game level" read={() => window.rail}
      onChange={(value, gesture) => {
        // The music takes the value set, as the session would.
        changed(value);
        window.rail = { ...window.rail, value: value ?? window.rail.initial };
        if (gesture) window.gestures.push(gesture);
      }} />
  </div>,
);
