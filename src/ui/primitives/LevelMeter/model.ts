// What a level meter shows for a peak (1 is full scale): how full it is, and
// whether it runs hot (from 0.8) or clips (from 1).
export function meterLevel(peak: number) {
  return {
    height: Math.round(Math.max(0, Math.min(1, peak)) * 100) + "%",
    hot: peak >= 0.8 && peak < 1,
    clip: peak >= 1,
  };
}

// Writes `peak` to a meter's fill, touching only what changed.
export function paintMeter(fill: HTMLElement, peak: number) {
  const { height, hot, clip } = meterLevel(peak);
  if (fill.style.height !== height) fill.style.height = height;
  fill.toggleAttribute("data-hot", hot);
  fill.toggleAttribute("data-clip", clip);
  if (fill.classList.contains("hot") !== hot) fill.classList.toggle("hot", hot);
  if (fill.classList.contains("clip") !== clip) fill.classList.toggle("clip", clip);
}
