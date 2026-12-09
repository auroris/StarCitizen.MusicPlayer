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

// The seek bar shows for a segment or a part being auditioned; a loop shows
// only its time.
export const showsSeekBar = ({ segment = false, looping = false, auditioning = false }) => (segment || auditioning) && !looping;
