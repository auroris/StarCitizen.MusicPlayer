import { clock } from "../ui.ts";

// "0:03 / 0:08".
export const timeLabel = (position: number, duration: number) => clock(position) + " / " + clock(duration);

// The background size that paints `value` of `max` as played.
export const playedFill = (value: number, max: number) =>
  (max > 0 ? 100 * value / max : 0) + "% 4px, 100% 4px";

// A seek bar's range for `duration`, as the input's max attribute.
export const seekMax = (duration: number) => String(Math.max(0, duration || 0));
