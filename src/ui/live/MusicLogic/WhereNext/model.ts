import type { LiveEntry, LiveOption, KeyedOption } from "../../../../../types/live.d.ts";

// What Music Logic's "Where next" window shows, worked out with no DOM.

// When a pick takes effect.
export const WHEN = [
  ["soon", "as soon as the music allows", "The change is made now; the music moves at the next decision point its transition waits for"],
  ["last", "at the last decision point", "The piece plays on; the change is made in time for its last decision point"],
] as const;

// What the list says under it: none at all, nothing matching, or no way on.
export const emptyText = (entry: unknown, total: number) =>
  !entry ? "The options appear with the first piece." : total ? "Nothing matches the filter." : "No game input leads anywhere else from here.";

// "3 of 7 ways on", or "" with none.
export const countText = (shown: number, total: number) => (total ? (shown === total ? shown : shown + " of " + total) + " ways on" : "");

// The class a destination's row has for listening history: unheard or
// heard before; none for a row elsewhere in the game.
export const heardClass = (o: Pick<LiveOption, "status" | "elsewhere">) =>
  o.elsewhere ? "" : o.status === "Unheard music" || o.status === "Includes unheard music" ? " unheard" : o.status === "Heard before" ? " heard" : "";

const text = (o: LiveOption) =>
  [o.label, o.music, o.status, ...(o.needs ?? []).flatMap((n) => [n.name, n.valueName])]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

// The options as the window lists them: what the music does on its own,
// the changes that fit where it is, and the rest of the game. `key` is the
// number key that picks the option (its place among all of them), or 0, and
// 0 for every option unless `keyed`: the keys act on the piece playing only.
export function optionSections(options: LiveOption[], query = "", keyed = true) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const out: {own: KeyedOption[]; here: KeyedOption[]; elsewhere: KeyedOption[]; total: number} = { own: [], here: [], elsewhere: [], total: 0 };
  options.forEach((o, i) => {
    const row = { ...o, key: keyed && i < 9 ? i + 1 : 0 };
    if (o.kind !== "input") return void out.own.push(row);
    out.total++;
    const t = text(o);
    if (!words.every((w) => t.includes(w))) return;
    (o.elsewhere ? out.elsewhere : out.here).push(row);
  });
  return out;
}

// What a row says under its name: the inputs it sets, most telling first.
export const needsLabel = (o: LiveOption) =>
  (o.needs ?? []).map((n) => n.name + ": " + n.valueName).join(" · ");

// Which entry the window shows: the row it was opened from while that row
// exists, else the piece playing, else the newest.
export function shownIndex(entries: readonly Pick<LiveEntry, "id" | "state">[], pinned: string | null) {
  if (pinned != null && entries.some((e) => e.id === pinned))
    return entries.findIndex((e) => e.id === pinned);
  const current = entries.findIndex((e) => e.state === "current");
  return current >= 0 ? current : entries.length - 1;
}

export const windowKey = (entry: Pick<LiveEntry, "id" | "state" | "options"> | undefined, query: string) =>
  JSON.stringify([
    entry?.id,
    entry?.state === "current",
    query,
    (entry?.options ?? []).map((o) => [o.id, o.label, o.music, o.status, o.sync, o.elsewhere, needsLabel(o)]),
  ]);

// Keeps a box of the given size on screen.
export function clampTo(x: number, y: number, width: number, height: number, viewWidth: number, viewHeight: number, margin = 8) {
  return {
    x: Math.max(margin, Math.min(x, viewWidth - width - margin)),
    y: Math.max(margin, Math.min(y, viewHeight - height - margin)),
  };
}
