import { $, el, button, clock } from "./ui.js";

export function transportView(
  selected,
  segment,
  {
    audioAvailable = true,
    position,
    duration,
    running,
    looping,
    auditioning = false,
    onShowTracks,
    onToggle,
    onStop,
    onSeek,
    onDownload,
  },
) {
  const bar = el("div", "", "transport");

  const top = el("div", "", "transport-head");
  const titleWrap = el("div", "", "track-title");
  if (onShowTracks) {
    const showTracks = button("▸ Tracks", onShowTracks, "ghost-btn sidebar-restore-btn");
    showTracks.title = "Show track list (Ctrl+B)";
    titleWrap.append(showTracks);
  }
  const nameEl = el("h2", selected.name);
  nameEl.title = selected.name;
  titleWrap.append(nameEl);
  if (selected.locations.size) {
    titleWrap.append(
      el("span", [...selected.locations].join(" · "), "kicker"),
    );
  }
  const actions = el("div", "", "transport-actions");
  if (audioAvailable) actions.append(button("↓ Download", onDownload, "ghost-btn"));
  top.append(titleWrap, actions);

  const deck = el("div", "", "transport-deck");
  const playBtn = button(
    looping
      ? "■ Stop loop"
      : auditioning
        ? "■ Stop part"
        : running
          ? "❚❚ Pause"
          : "▶ Play",
    onToggle,
    "primary play-btn",
  );
  playBtn.title = "Play / Pause (Space)";
  const stopBtn = button("■", onStop, "icon-btn");
  stopBtn.title = "Stop";
  stopBtn.setAttribute("aria-label", "Stop");

  playBtn.disabled = stopBtn.disabled = !audioAvailable;
  if (!audioAvailable) playBtn.title = "Playback requires the matching game installation.";
  deck.append(playBtn, stopBtn);

  const durationSec =
    duration !== undefined ? duration : (segment?.durationMs || 0) / 1000;
  if ((segment || auditioning) && !looping) {
    const seek = el("input", "", "seek-slider");
    seek.id = "seek";
    seek.type = "range";
    seek.min = 0;
    seek.max = durationSec;
    seek.step = 0.01;
    seek.value = Math.min(position, durationSec);
    seek.setAttribute("aria-label", "Seek");
    const endDrag = () => {
      delete seek.dataset.drag;
    };
    seek.addEventListener("pointerdown", event => seek.setPointerCapture?.(event.pointerId));
    seek.addEventListener("lostpointercapture", endDrag);
    seek.addEventListener("pointerup", endDrag);
    seek.addEventListener("pointercancel", endDrag);
    seek.addEventListener("blur", endDrag);
    seek.oninput = () => {
      seek.dataset.drag = "yes";
      const time = $(".time");
      if (time) time.textContent = clock(+seek.value) + " / " + clock(+seek.max);
    };
    seek.onchange = () => {
      endDrag();
      onSeek(+seek.value);
    };
    deck.append(seek);
  } else {
    deck.append(el("span", looping ? "Looping embedded region" : "", "seek-spacer"));
  }

  deck.append(
    el(
      "span",
      clock(position) + " / " + clock(durationSec),
      "time",
    ),
  );

  bar.append(top, deck);
  return bar;
}
