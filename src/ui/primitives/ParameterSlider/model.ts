// A game parameter's rail: its range, the value set and where it starts.
export interface Rail { min: number; max: number; initial: number; value: number; actual?: number }

// The value's text: four significant digits, no trailing zeros.
export const railText = (value: number) => String(Number(value.toPrecision(4)));

// The background size that paints the rail up to `actual`, the value the
// music is at (which may lag the value set while it glides).
export function railFill(actual: number, min: number, max: number) {
  const span = max - min;
  const fraction = span > 0 ? Math.min(1, Math.max(0, (actual - min) / span)) : 0;
  return (fraction * 100) + "% 3px, 100% 3px";
}

// Whether a rail moved or resized since `start` by more than half a pixel:
// a range input reads its value from where the pointer is on the rail, so
// once the rail has moved under a drag, the drag gives no more values.
export const railMoved = (start: { left: number; width: number }, now: { left: number; width: number }) =>
  Math.abs(now.left - start.left) > 0.5 || Math.abs(now.width - start.width) > 0.5;
