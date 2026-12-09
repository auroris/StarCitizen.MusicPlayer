import type { LiveLine } from "../../../../../../../types/live.d.ts";
import { lineSpot } from "../../../../view-model.ts";

// Keys for an entry's history lines that stay put while a line's text
// changes (a logic line counting its repeats): its spot, and which of the
// lines at that spot it is.
export function lineKeys(lines: readonly LiveLine[]) {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const spot = lineSpot(line),
      n = seen.get(spot) ?? 0;
    seen.set(spot, n + 1);
    return spot + "#" + n;
  });
}
