// A seek bar: a range input and its "0:03 / 0:08" readout. `read()` gives
// the position and length on each frame; while the bar is dragged it shows
// where the thumb is instead, and `onSeek` gets the value when the drag (or
// a key) commits it. With `wrap`, the input sits in a track with
// `children` (ticks drawn over the bar), and the div's background is the one
// painted.
import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import { useFrame } from "../../use-frame.ts";
import { playedFill, seekMax, timeLabel } from "./model.ts";
import * as styles from "./SeekBar.module.css";

export interface SeekBarProps {
  label: string;
  read: () => { position: number; duration: number };
  onSeek: (seconds: number) => void;
  wrap?: boolean;
  wrapTitle?: string;
  disabled?: boolean;
  children?: ComponentChildren;
}

export function SeekBar({ label, read, onSeek, wrap, wrapTitle, disabled, children }: SeekBarProps) {
  const input = useRef<HTMLInputElement | null>(null),
    track = useRef<HTMLDivElement | null>(null),
    time = useRef<HTMLSpanElement | null>(null),
    dragging = useRef(false);
  const paint = (value: number, max: number) => {
    const fill = playedFill(value, max);
    const painted = (track.current ?? input.current)!;
    if (painted.style.backgroundSize !== fill) painted.style.backgroundSize = fill;
    const text = timeLabel(value, max);
    if (time.current && time.current.textContent !== text) time.current.textContent = text;
  };
  useFrame(() => {
    const bar = input.current;
    if (!bar || dragging.current) return;
    const { position, duration } = read();
    const max = seekMax(duration);
    if (bar.max !== max) bar.max = max;
    if (Math.abs(Number(bar.value) - position) > 0.005) bar.value = String(position);
    paint(position, duration);
  });
  const release = () => void (dragging.current = false);
  const bar = (
    <input
      ref={input} disabled={disabled} class={styles.slider} type="range" min="0" step="0.01" aria-label={label}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        dragging.current = true;
      }}
      onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release} onBlur={release}
      onInput={(event) => paint(Number(event.currentTarget.value), Number(event.currentTarget.max))}
      onChange={(event) => {
        release();
        onSeek(Number(event.currentTarget.value));
      }}
    />
  );
  return (
    <>
      {wrap ? <div ref={track} class={styles.track} title={wrapTitle}>{bar}{children}</div> : bar}
      <span ref={time} role="timer" aria-label={label + " time"} class={styles.time} />
    </>
  );
}
