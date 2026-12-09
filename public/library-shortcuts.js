// The Library's keyboard shortcuts: which action a keydown means in the
// Library's current state. The caller gathers the state, preventDefaults the
// event whenever an action comes back, and carries the action out:
//   { type: "sidebar" }                      toggle the sidebar (Ctrl/Cmd+B)
//   { type: "history", step: -1 | 1 }        Alt+Left / Alt+Right
//   { type: "closePane" }                    Escape with the versions pane open
//   { type: "stop" | "pause" | "play" }      Space
//   { type: "begin" }                        Space or Enter in the track list
//   { type: "variation", step: -1 | 1 }      [ and ], however the layout types them
// state: { liveMode, dialogOpen, typing, activeTag, paneOpen, canBack,
// canForward, selected, audioAvailable, hasVariations, looping, auditioning,
// playing, inTrackList }.
export function libraryKeyAction(e, state) {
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
  if (e.repeat || e.metaKey || state.typing || dialogOpen) return null;
  // [ and ] are judged by the character typed: many layouts type them with
  // AltGr (reported on Windows as Ctrl+Alt) or, on macOS, Option. Ctrl
  // without Alt is a real shortcut, and stays excluded.
  if ((e.key === "[" || e.key === "]") && (!e.ctrlKey || e.altKey || e.getModifierState?.("AltGraph"))) {
    if (!state.hasVariations) return null;
    return { type: "variation", step: e.key === "[" ? -1 : 1 };
  }
  if (e.ctrlKey || e.altKey) return null;
  // A track list row is a radio button, whose own Space only clicks it:
  // that picks the track again, which restarts it when something plays and
  // does nothing when nothing does. In the list, Space and Enter play the
  // picked track from its start.
  if ((e.code === "Space" || e.key === "Enter") && state.inTrackList && state.selected && state.audioAvailable)
    return { type: "begin" };
  if (e.code === "Space" && state.selected && state.audioAvailable) {
    // Space belongs to a focused button, summary, track or version row, or slider.
    if (["BUTTON", "INPUT", "SUMMARY"].includes(state.activeTag)) return null;
    if (state.looping || state.auditioning) return { type: "stop" };
    return { type: state.playing ? "pause" : "play" };
  }
  return null;
}

// The Library's window keydown listener: gathers the state from the
// Library's parts, asks libraryKeyAction and carries the action out.
// `isLive()`: Music Logic is shown; `linksActive()`: the page links handle
// Alt+Left/Right as browser history; `panes`: the Versions pane state;
// `audioAvailable()`: there is audio to play.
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
  typingTarget,
  onStatus,
  doc = document,
}) {
  return (e) => {
    if (isLive()) return;
    if (linksActive() && e.altKey && ["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const active = doc.activeElement;
    const action = libraryKeyAction(e, {
      liveMode: isLive(),
      dialogOpen: Boolean(doc.querySelector("dialog[open]")),
      typing: typingTarget(active),
      activeTag: active?.tagName,
      paneOpen: panes.open,
      canBack: selection.history.canBack(),
      canForward: selection.history.canForward(),
      selected: Boolean(selection.selected),
      audioAvailable: audioAvailable(),
      hasVariations: selection.choices.length > 1 && Boolean(selection.segment),
      looping: playback.looping(),
      auditioning: playback.auditioning(),
      playing: playback.playing(),
      inTrackList: active?.tagName === "INPUT" && active.type === "radio" && Boolean(active.closest?.("#results")),
    });
    if (!action) return;
    e.preventDefault();
    if (action.type === "sidebar") toggleSidebar();
    else if (action.type === "history") selection.navigateHistory(action.step);
    else if (action.type === "closePane") closeVersionsPane();
    else if (action.type === "stop") playback.stop();
    else if (action.type === "pause") playback.pause();
    else if (action.type === "play") playback.play().catch((err) => onStatus(err.message));
    else if (action.type === "begin") playback.play(0).catch((err) => onStatus(err.message));
    else if (action.type === "variation")
      selectVariation(adjacentVariation(selection.choices, selection.segment.id, action.step));
  };
}
