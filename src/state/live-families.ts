import type { LiveLine } from "../../types/live.d.ts";

// "Filter": the families of history lines, by the kinds each holds,
// and whether each is shown before the listener chooses. Which are shown is
// the view's alone: the session and its snapshot carry every line.
export const FAMILIES = [
  { id: "yours", label: "Yours", kinds: ["input", "pick", "waiting"], on: true, title: "Your changes and picks, and changes still held back" },
  { id: "game", label: "Game state", kinds: ["game", "kept"], on: true, title: "What the game set, and start settings kept" },
  { id: "system", label: "Music system", kinds: ["transition", "playback", "event", "stinger", "swap", "bridge"], on: true, title: "Transitions, playback, in-music events, stingers, layer swaps and bridges" },
  { id: "logic", label: "Logic timers", kinds: ["logic"], on: false, title: "What the game's silent logic lanes play and time" },
];
export const SHOWN_KEY = "sc-music.live-history";
const familyOf = new Map(FAMILIES.flatMap((f) => f.kinds.map((k) => [k, f.id])));
// The families shown, from what was saved ({ id: boolean }); the defaults
// where nothing usable was.
export const shownFamilies = (saved: Record<string, unknown> | null) =>
  Object.fromEntries(FAMILIES.map((f) => [f.id, typeof saved?.[f.id] === "boolean" ? saved[f.id] as boolean : f.on]));
// A line of no family belongs to the game.
export const lineFamily = (line: LiveLine) => familyOf.get(line.kind ?? "game") ?? "game";
export const shownLines = (history: LiveLine[], shown: Record<string, boolean>) =>
  history.filter((line) => shown[lineFamily(line)] !== false);
