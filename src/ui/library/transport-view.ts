import type { LibraryCue } from "../../catalog/library.ts";
import type { PlayableSegment } from "../../../types/player.d.ts";
import { seekBar, timeLabel } from "../primitives/seek-bar.ts";
import { el, button } from "../primitives/ui.ts";

// What the Library's play button says and whether it can be pressed.
export function transportPlayState({ audioAvailable = true, running = false, looping = false, auditioning = false } = {}) {
  return {
    text: looping
      ? "■ Stop loop"
      : auditioning
        ? "■ Stop part"
        : running
          ? "❚❚ Pause"
          : "▶ Play",
    title: audioAvailable
      ? "Play / Pause (Space)"
      : "Playback requires the matching game installation.",
    disabled: !audioAvailable,
  };
}

export function transportView(
  selected: LibraryCue,
  segment: PlayableSegment | null | undefined,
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
  }: {
    audioAvailable?: boolean; position: number; duration?: number; running: boolean; looping: boolean; auditioning?: boolean;
    onShowTracks?: () => void; onToggle: () => void; onStop: () => void; onSeek: (at: number) => void; onDownload: () => void;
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
  if (audioAvailable) actions.append(button("↓ Export track", onDownload, "ghost-btn"));
  top.append(titleWrap, actions);

  const deck = el("div", "", "transport-deck");
  const play = transportPlayState({ audioAvailable, running, looping, auditioning });
  const playBtn = button(play.text, onToggle, "primary play-btn");
  playBtn.title = play.title;
  const stopBtn = button("■", onStop, "icon-btn");
  stopBtn.title = "Stop";
  stopBtn.setAttribute("aria-label", "Stop");

  playBtn.disabled = stopBtn.disabled = play.disabled;
  deck.append(playBtn, stopBtn);

  const durationSec =
    duration !== undefined ? duration : (segment?.durationMs || 0) / 1000;
  let update: (position: number, duration: number) => boolean;
  if ((segment || auditioning) && !looping) {
    const seek = seekBar("Seek", onSeek);
    seek.input.id = "seek";
    deck.append(seek.input, seek.time);
    update = seek.update;
  } else {
    const time = el("span", "", "time");
    deck.append(el("span", looping ? "Looping embedded region" : "", "seek-spacer"), time);
    update = (position, duration) => {
      time.textContent = timeLabel(position, duration);
      return true;
    };
  }
  update(position, durationSec);
  bar.append(top, deck);
  return { root: bar, update };
}
