// The Library's keyboard shortcuts: which action a keydown means in the
// Library's current state. The caller gathers the state, preventDefaults the
// event whenever an action comes back, and carries the action out:
//   { type: "sidebar" }                      toggle the sidebar (Ctrl/Cmd+B)
//   { type: "history", step: -1 | 1 }        Alt+Left / Alt+Right
//   { type: "closePane" }                    Escape with the versions pane open
//   { type: "stop" | "pause" | "play" }      Space
//   { type: "begin" }                        Enter: play the selected track from its start
//   { type: "track", step: -1 | 1 }          Up / Down: the track above or below
//   { type: "variation", step: -1 | 1 }      Left / Right, or [ and ] however the layout types them
//   { type: "none" }                         Left / Right where the track has one version
// state: { liveMode, dialogOpen, typing, focus, paneOpen, canBack,
// canForward, selected, audioAvailable, hasVariations, looping, auditioning,
// playing }.
import type { Playback, Selection, Panes } from "../../../types/library-ui.d.ts";
import type { ChoiceId } from "../../catalog/library.ts";

type ShortcutState = Record<"liveMode" | "dialogOpen" | "typing" | "paneOpen" | "canBack" | "canForward" | "selected" | "audioAvailable" | "hasVariations" | "looping" | "auditioning" | "playing", boolean> & { focus?: ReturnType<typeof focusKind> };
type Action = { type: "sidebar" | "closePane" | "stop" | "pause" | "play" | "begin" | "none" } | { type: "history" | "variation" | "track"; step: number };
export function libraryKeyAction(e: KeyboardEvent, state: ShortcutState): Action | null {
  // The Library's keys belong to the Library; Music Logic has its own.
  if (state.liveMode) return null;
  // A focused control (such as a fader's role="button" readout) handled it.
  if (e.defaultPrevented) return null;
  const { dialogOpen } = state;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b" && !dialogOpen)
    return { type: "sidebar" };
  if (e.altKey && e.key === "ArrowLeft" && !dialogOpen && state.canBack)
    return { type: "history", step: -1 };
  if (e.altKey && e.key === "ArrowRight" && !dialogOpen && state.canForward)
    return { type: "history", step: 1 };
  if (e.key === "Escape" && state.paneOpen && !dialogOpen) return { type: "closePane" };
  if (e.metaKey || state.typing || dialogOpen) return null;
  // [ and ] are judged by the character typed: many layouts type them with
  // AltGr (reported on Windows as Ctrl+Alt) or, on macOS, Option. Ctrl
  // without Alt is a real shortcut, and stays excluded.
  if ((e.key === "[" || e.key === "]") && (!e.ctrlKey || e.altKey || e.getModifierState?.("AltGraph"))) {
    if (e.repeat || !state.hasVariations) return null;
    return { type: "variation", step: e.key === "[" ? -1 : 1 };
  }
  if (e.ctrlKey || e.altKey || e.shiftKey) return null;
  // The rest work anywhere on the page, as in a media player, but a focused
  // control keeps the keys it uses itself: a slider or another radio group
  // its arrows, a button, summary or link Space and Enter, another input
  // Space (state.focus, from focusKind()). Arrows repeat while held.
  const focus = state.focus ?? "page";
  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    if (focus === "slider" || focus === "radio") return null;
    return { type: "track", step: e.key === "ArrowUp" ? -1 : 1 };
  }
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    if (focus === "slider" || focus === "radio") return null;
    // { type: "none" } only keeps a track row from moving along the list.
    return state.hasVariations ? { type: "variation", step: e.key === "ArrowLeft" ? -1 : 1 } : { type: "none" };
  }
  if (e.repeat || !state.selected || !state.audioAvailable) return null;
  if (e.key === "Enter") {
    if (focus === "button" || focus === "radio") return null;
    return { type: "begin" };
  }
  if (e.code === "Space") {
    if (focus !== "page" && focus !== "list") return null;
    if (state.looping || state.auditioning) return { type: "stop" };
    return { type: state.playing ? "pause" : "play" };
  }
  return null;
}

// What kind of control has the focus, for the keys it keeps: "list" (a
// track row), "radio" (any other radio button), "slider", "button" (a
// button, summary, link, or role=button/tab), "input" (any other input),
// or "page".
export function focusKind(node: (Element & { type?: string }) | null) {
  const tag = node?.tagName, role = node?.getAttribute?.("role");
  if (tag === "INPUT" && node?.type === "radio") return node.closest?.('[role="radiogroup"][aria-label="Tracks"]') ? "list" : "radio";
  if ((tag === "INPUT" && node?.type === "range") || role === "slider") return "slider";
  if (["BUTTON", "SUMMARY", "A"].includes(tag ?? "") || role === "button" || role === "tab") return "button";
  if (tag === "INPUT") return "input";
  return "page";
}

// The Library's window keydown listener: gathers the state from the
// Library's parts, asks libraryKeyAction and carries the action out.
// `isLive()`: Music Logic is shown; `linksActive()`: the page links handle
// Alt+Left/Right as browser history; `panes`: the Versions pane state;
// `audioAvailable()`: there is audio to play; `stepTrack(step)`: select the
// track above or below in the list.
export function libraryKeyHandler({
  isLive,
  linksActive,
  selection,
  playback,
  panes,
  audioAvailable,
  toggleSidebar,
  closeVersionsPane,
  selectVariation,
  adjacentVariation,
  stepTrack,
  typingTarget,
  onStatus,
  doc = document,
}: {
  isLive: () => boolean; linksActive: () => boolean; selection: Selection; playback: Playback; panes: Panes;
  audioAvailable: () => boolean; toggleSidebar: () => void; closeVersionsPane: () => void;
  selectVariation: (id: ChoiceId | null) => void; adjacentVariation: (choices: ChoiceId[], id: ChoiceId, step: number) => ChoiceId | null;
  stepTrack: (step: number) => void; typingTarget: (el: HTMLElement | null) => boolean; onStatus: (message: string) => void; doc?: Document;
}) {
  // `checks`: whether a dialog is open and the focus is typing, as the
  // page's one key listener (ui/shortcuts.ts) found them.
  return (e: KeyboardEvent, checks?: { dialogOpen: boolean; typing: boolean }) => {
    if (isLive()) return;
    if (linksActive() && e.altKey && ["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const active = doc.activeElement as HTMLElement | null;
    const action = libraryKeyAction(e, {
      liveMode: isLive(),
      dialogOpen: checks?.dialogOpen ?? Boolean(doc.querySelector("dialog[open]")),
      typing: checks?.typing ?? typingTarget(active),
      focus: focusKind(active),
      paneOpen: panes.open,
      canBack: selection.history.canBack(),
      canForward: selection.history.canForward(),
      selected: Boolean(selection.selected),
      audioAvailable: audioAvailable(),
      hasVariations: selection.choices.length > 1 && Boolean(selection.segment),
      looping: playback.looping(),
      auditioning: playback.auditioning(),
      playing: playback.playing(),
    });
    if (!action) return;
    e.preventDefault();
    if (action.type === "sidebar") toggleSidebar();
    else if (action.type === "history") selection.navigateHistory(action.step);
    else if (action.type === "closePane") closeVersionsPane();
    else if (action.type === "stop") playback.stop();
    else if (action.type === "pause") playback.pause();
    else if (action.type === "play") playback.play().catch((err) => onStatus(err.message));
    else if (action.type === "track") stepTrack(action.step);
    else if (action.type === "begin") playback.play(0).catch((err) => onStatus(err.message));
    else if (action.type === "variation" && selection.segment)
      selectVariation(adjacentVariation(selection.choices, selection.segment.id, action.step));
  };
}
