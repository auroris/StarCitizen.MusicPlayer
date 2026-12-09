import type { LiveSnapshot, LiveLine, LiveEntry, LiveOption, KeyedOption } from "../../../types/live.d.ts";

// What the Music Logic view shows and does, worked out from a snapshot and
// a keypress with no DOM: the pure half of live-view.ts, which re-exports
// all of it.
import { clock, typingTarget } from "../primitives/ui.ts";

// Number key → option index, or -1.
export const optionIndex = (key: string, count: number) =>
  /^[1-9]$/.test(key) && Number(key) <= count ? Number(key) - 1 : -1;

// Ctrl/Cmd+Z undoes; Ctrl/Cmd+Shift+Z and Ctrl/Cmd+Y redo. "" for any other key.
export const historyKey = (ev: KeyboardEvent) => {
  if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return "";
  const key = String(ev.key).toLowerCase();
  if (key === "z") return ev.shiftKey ? "redo" : "undo";
  return key === "y" && !ev.shiftKey ? "redo" : "";
};

export const fraction = (position: number, duration: number) =>
  duration > 0 ? Math.min(1, Math.max(0, position / duration)) : 0;

// What the main button says and which handler it calls in each phase.
export const playAction = (phase: string): { text: string; handler: "onBegin" | "onPlayPause"; title: string } =>
  phase === "setup"
    ? { text: "▶ Play", handler: "onBegin", title: "Begin" }
    : phase === "playing"
      ? { text: "❚❚ Pause", handler: "onPlayPause", title: "Pause (Space)" }
      : { text: "▶ Play", handler: "onPlayPause", title: "Play (Space)" };

// What the top bar's buttons and title show for a snapshot.
export function liveTransportModel(s: LiveSnapshot) {
  const action = playAction(s.phase);
  const c = s.current;
  return {
    playText: s.starting ? "Loading" : action.text,
    playTitle: s.starting ? "Starting playback" : action.title,
    playLoading: !!s.starting,
    playDisabled: !!s.starting,
    stopDisabled: !s.starting && (s.phase === "setup" || s.phase === "stopped"),
    resetDisabled: !s.entries.length,
    undoDisabled: !s.canUndo,
    redoDisabled: !s.canRedo,
    saveDisabled: !s.entries.length,
    loadDisabled: !!s.busy,
    downloadDisabled: !s.canDownload || !!s.busy,
    downloadText: s.busy ?? "↓ Export mix",
    title: c?.name ?? "Music Logic",
    titleTip: c?.name ?? "",
    kicker: c ? "#" + (c.index + 1) + " of " + s.entries.length : "",
    seekDisabled: !c,
  };
}

// What a keypress on the document does, or null to let it through. The
// caller has already ruled out an open dialog and a hidden view. Returns
// { type: "history", handler }, { type: "play", handler } (handler null
// while playback is starting), { type: "ways", show } or
// { type: "choose", index, id, when }; each one is preventDefault-ed.
export function liveKeyAction(ev: KeyboardEvent, snap: LiveSnapshot | null, ways: { open: boolean; pinned: string | null; when: string }) {
  // A control that handled the key itself (a role=button readout) keeps it.
  if (!snap || ev.defaultPrevented || typingTarget(ev.target as HTMLElement | null)) return null;
  const history = historyKey(ev);
  if (history) return { type: "history" as const, handler: history === "undo" ? "onUndo" as const : "onRedo" as const };
  if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat) return null;
  if (ev.code === "Space") {
    if (["BUTTON", "INPUT", "SUMMARY"].includes((ev.target as HTMLElement | null)?.tagName ?? "")) return null;
    return { type: "play" as const, handler: snap.starting ? null : playAction(snap.phase).handler };
  }
  const index = currentIndex(snap.entries);
  const e = snap.entries[index];
  if (!e) return null;
  if (ev.key === "w" || ev.key === "W")
    return { type: "ways" as const, show: !(ways.open && ways.pinned == null) };
  const i = optionIndex(ev.key, e.options.length);
  if (i < 0) return null;
  const o = e.options[i];
  return { type: "choose" as const, index, id: o.id, when: o.kind === "input" ? ways.when : "soon" };
}

export const layersLabel = (layers: LiveEntry["layers"] | undefined) =>
  layers?.total ? layers.audible + "/" + layers.total + " layers" : "";

// Entries newest first, each with its index in the snapshot (oldest first).
export const newestFirst = (entries: LiveEntry[]) =>
  entries.map((entry, index) => ({ entry, index })).reverse();

// The predicted next track, shown above the log where the log ends with the
// entry playing. Further back the next track is no prediction: it is the
// entry above. Null where there is none to show.
export const predictedNext = (s: LiveSnapshot) =>
  s.current && s.nextTrackName && s.current.index === s.entries.length - 1 ? s.nextTrackName : null;

// Structural key of an entry's choice buttons.
export const optionsKey = (options: KeyedOption[]) =>
  JSON.stringify(options.map((o) => [o.id, o.label, o.detail, o.key]));

// Index of the entry the number keys act on, or -1.
export const currentIndex = (entries: LiveEntry[]) =>
  entries.findIndex((e) => e.state === "current");

// What an entry's row shows of its options: Continue and Finish as buttons
// (with their number keys while it is the piece playing, the one the keys
// act on), how many changes of game input the "Where next"
// window lists, and the one picked, if any.
export function rowOptions(e: LiveEntry) {
  const quick: KeyedOption[] = [],
    inputs: KeyedOption[] = [];
  const keyed = e.state === "current";
  e.options.forEach((o, i) =>
    (o.kind === "input" ? inputs : quick).push({ ...o, key: keyed && i < 9 ? i + 1 : 0 }),
  );
  return {
    quick,
    ways: inputs.length,
    picked: inputs.find((o) => o.id === e.selected) ?? null,
  };
}

export const pickedLabel = (e: LiveEntry, picked: LiveOption | null) =>
  !picked
    ? ""
    : "→ " + (picked.music || picked.label) +
      (e.waiting ? " · at the last decision point" : picked.sync ? " · " + picked.sync : "");

// The kinds of mark that show where a change is heard, one tick each.
export const LANDINGS = ["planned", "held", "applied", "pointed"];

// A history line's time, to the tenth: "1:04.5".
export const historyTime = (seconds: number) => {
  const tenths = Math.round(seconds * 10);
  return clock(tenths / 10) + "." + tenths % 10;
};

// What a history line says after its time.
export const lineText = (line: LiveLine) => {
  if (line.when == null) return line.text;
  // Where it lands comes before a closing remark: "… at 5:04.5 (cancelled)".
  const tail = line.remarks && line.text.endsWith(line.remarks) ? line.remarks : "";
  return line.text.slice(0, line.text.length - tail.length) + " at " + historyTime(line.when) + tail;
};

// The listener's own lines can be taken out of the log; a change still held
// back can be cancelled.
const REMOVABLE = { input: "Remove this change", pick: "Remove this pick", waiting: "Cancel this waiting change" };
export const removeLabel = (line: LiveLine) => REMOVABLE[line?.kind as keyof typeof REMOVABLE] ?? "";
// What the × of a line marked required says before its removal is tried.
export const DEPENDS = "The music may depend on it; point here to check.";

export const droppedNote = (n: number) =>
  n === 1 ? "1 later pick no longer applies" : n + " later picks no longer apply";

// What the status line says once a line's event is removed.
export const removalStatus = (r: { label: string; dropped: number }) =>
  'Removed "' + r.label + '"' + (r.dropped ? "; " + droppedNote(r.dropped) : "");

// What makes a line the same line from one update to the next.
export const lineKey = (line: LiveLine) =>
  JSON.stringify([line.kind, line.input, line.commands, line.gesture, line.entry, line.option, line.mark, line.text, line.at]);
// The same, but for what it says: a logic line counts its repeats.
export const lineSpot = (line: LiveLine) =>
  JSON.stringify([line.kind, line.input, line.commands, line.gesture, line.entry, line.option, line.mark, line.at]);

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
// The lines the families shown let through; a line of no family is the game's.
export const shownLines = (history: LiveLine[], shown: Record<string, boolean>) =>
  history.filter((line) => shown[familyOf.get(line.kind ?? "game") ?? "game"] !== false);
