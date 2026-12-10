// A game parameter's slider. `read()` gives on each frame the rail as the
// music has it (range, value set, where the music is); while a drag holds the
// slider, its range and value wait for the drag to end. Every move calls
// `onChange(value, gesture)`, one gesture object per drag, so a drag makes
// one history line; a double-click returns to the initial value with
// `onChange(null)`.
import { useEffect, useRef } from "preact/hooks";
import { useFrame } from "../../use-frame.ts";
import { railFill, railMoved, railText, type Rail } from "./model.ts";
import * as styles from "./ParameterSlider.module.css";

export interface ParameterSliderProps {
  name: string;
  layout?: "library" | "live";
  waiting?: boolean;
  read: () => Rail;
  onChange: (value: number | null, gesture?: object) => void;
}

interface Drag { abort: AbortController; start: DOMRect; good: string; shifted: boolean; gesture?: object }

export function ParameterSlider({ name, layout, waiting, read, onChange }: ParameterSliderProps) {
  const input = useRef<HTMLInputElement | null>(null), value = useRef<HTMLOutputElement | null>(null);
  const drag = useRef<Drag | null>(null), initial = useRef(0);
  const show = (number: number) => {
    const text = railText(number);
    if (value.current && value.current.textContent !== text) value.current.textContent = text;
  };
  const release = () => {
    drag.current?.abort.abort();
    drag.current = null;
    input.current?.removeAttribute("data-drag");
  };
  useEffect(() => release, []);
  useFrame(() => {
    const rail = input.current;
    if (!rail) return;
    const p = read();
    initial.current = p.initial;
    if (!drag.current) {
      if (rail.min !== String(p.min)) rail.min = String(p.min);
      if (rail.max !== String(p.max)) rail.max = String(p.max);
      if (Number(rail.value) !== p.value || rail.value === "") rail.value = String(p.value);
      show(p.value);
    }
    const fill = railFill(p.actual ?? p.value, Number(rail.min), Number(rail.max));
    if (rail.style.backgroundSize !== fill) rail.style.backgroundSize = fill;
  });
  return (
    <>
      <input
        ref={input} class={layout ? styles.rail : undefined} data-layout={layout} data-waiting={waiting ? "" : undefined} type="range" step="any" aria-label={name}
        onPointerDown={(event) => {
          release();
          const rail = event.currentTarget, abort = new AbortController();
          drag.current = { abort, start: rail.getBoundingClientRect(), good: rail.value, shifted: false };
          rail.setAttribute("data-drag", "");
          const surface = rail.ownerDocument.defaultView ?? rail;
          surface.addEventListener("pointerup", release, { signal: abort.signal, capture: true });
          surface.addEventListener("pointercancel", release, { signal: abort.signal, capture: true });
          surface.addEventListener("blur", release, { signal: abort.signal });
        }}
        onChange={() => drag.current || release()}
        onInput={(event) => {
          const rail = event.currentTarget, held = drag.current;
          if (held && (held.shifted ||= railMoved(held.start, rail.getBoundingClientRect()))) {
            rail.value = held.good;
            return;
          }
          if (held) held.good = rail.value;
          show(Number(rail.value));
          onChange(Number(rail.value), held ? (held.gesture ??= {}) : {});
        }}
        onDblClick={(event) => {
          event.currentTarget.value = String(initial.current);
          show(initial.current);
          onChange(null);
        }}
      />
      <output class={layout ? styles.readout : undefined} data-layout={layout} ref={value} />
    </>
  );
}
