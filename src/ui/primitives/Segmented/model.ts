// A segmented choice's options: [id, text, hint?]. One option is no choice.
export type SegmentOption = readonly [id: string, text: string, hint?: string];

export function checkOptions(options: readonly unknown[]) {
  if (options.length < 2) throw new RangeError("Segmented controls require at least two options");
}

// Whether `id` is chosen: one id for a single choice, a list for several.
export const isChosen = (value: string | readonly string[], id: string) =>
  typeof value === "string" ? value === id : value.includes(id);
