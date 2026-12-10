// A gain fader: a vertical range input in dB and its readout. A pointer drag
// snaps to unity near 0 dB; a right-click sets 0 dB; a double-click, or a
// click (Enter, Space) on the readout when `resettable`, returns to `base`.
// `onLevel` hears every move and `onCommit` once a gesture ends. While the
// engine plays, `read()` gives on each frame the applied gain and whether
// the listener set their own (`manual`, at `setting`).
//
// The mixer strip places the slider and the readout apart, so useGainFader
// gives the two; GainFader draws them side by side.
import { useRef } from "preact/hooks";
import { useFrame } from "../../use-frame.ts";
import { faderFill, faderMax, faderMin, faderReadout, formatDb, resetHint, snapToUnity } from "./model.ts";
import * as styles from "./GainFader.module.css";

export interface GainFaderProps {
  label: string;
  level: number;
  base: number;
  resettable?: boolean;
  vertical?: boolean;
  onLevel: (db: number) => void;
  onReset?: () => void;
  onCommit?: () => void;
  read?: () => { db: number; manual: boolean; setting: number };
}

export function useGainFader({ label, level, base, resettable = false, vertical = false, onLevel, onReset, onCommit, read }: GainFaderProps) {
  const slider = useRef<HTMLInputElement | null>(null), value = useRef<HTMLOutputElement | null>(null);
  // Whether the gesture is the pointer's, and whether there was input since
  // the last commit: a drag released where it began fires no native change,
  // yet onLevel already ran.
  const gesture = useRef({ pointer: false, dirty: false });
  const hint = resetHint(base, resettable);

  const highlight = (setting: number) => {
    const input = slider.current!, readout = value.current!;
    readout.toggleAttribute("data-edited", setting !== base);
    input.style.backgroundSize = faderFill(input.valueAsNumber, Number(input.min), Number(input.max));
  };
  const show = (db: number) => {
    value.current!.textContent = formatDb(db) + " dB";
    highlight(db);
  };
  const commit = () => {
    gesture.current.dirty = false;
    onCommit?.();
  };
  const commitIfDirty = () => gesture.current.dirty && commit();
  const commitLevel = (db: number) => {
    slider.current!.value = String(db);
    onLevel(db);
    show(db);
    commit();
  };
  const resetToBase = () => {
    if (!resettable) return;
    if (!onReset) return commitLevel(base);
    slider.current!.value = String(base);
    onReset();
    show(base);
    commit();
  };

  useFrame(() => {
    const input = slider.current, readout = value.current;
    if (!input || !readout) return;
    if (!read) return highlight(input.valueAsNumber);
    const shown = faderReadout({ ...read(), base, resettable });
    const max = String(faderMax(base, shown.shown));
    if (input.max !== max) input.max = max;
    const at = String(Math.max(Number(input.min), shown.shown));
    if (input.value !== at) input.value = at;
    highlight(shown.highlighted);
    if (readout.textContent !== shown.text) readout.textContent = shown.text;
    if (readout.title !== shown.title) readout.title = shown.title;
    input.setAttribute("aria-valuetext", shown.text);
  });

  return {
    slider: (
      <input
        ref={slider} class={vertical ? styles.slider : undefined} type="range" min={faderMin(base)} max={faderMax(base)} step="0.5" value={level}
        aria-label={label + " gain"} title={"Right-click for 0.0 dB. Double-click to reset to " + base.toFixed(1) + " dB"}
        onPointerDown={() => void (gesture.current.pointer = true)}
        onPointerUp={commitIfDirty}
        onKeyDown={() => void (gesture.current.pointer = false)}
        onBlur={() => void (gesture.current.pointer = false)}
        onInput={(event) => {
          const input = event.currentTarget;
          gesture.current.dirty = true;
          const db = snapToUnity(input.valueAsNumber, gesture.current.pointer);
          if (db !== input.valueAsNumber) input.value = String(db);
          onLevel(input.valueAsNumber);
          show(input.valueAsNumber);
        }}
        onChange={commitIfDirty}
        onContextMenu={(event) => {
          event.preventDefault();
          commitLevel(0);
        }}
        onDblClick={resetToBase}
      />
    ),
    readout: (
      <output
        ref={value} class={vertical ? styles.readout : undefined} title={hint} tabIndex={resettable ? 0 : undefined} role={resettable ? "button" : undefined}
        onClick={resettable ? resetToBase : undefined}
        onKeyDown={resettable ? (event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          resetToBase();
        } : undefined}
      >{formatDb(level) + " dB"}</output>
    ),
  };
}

export function GainFader(props: GainFaderProps) {
  const { slider, readout } = useGainFader(props);
  return <>{slider}{readout}</>;
}
