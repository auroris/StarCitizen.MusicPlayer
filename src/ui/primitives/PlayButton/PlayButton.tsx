// The play button: its text says what a press does; `loading` shows the
// spinner while playback starts.
export function PlayButton({ text, title, disabled = false, loading = false, onPress }: {
  text: string; title: string; disabled?: boolean; loading?: boolean; onPress: () => void;
}) {
  return (
    <button type="button" class="primary play-btn" aria-busy={loading || undefined} title={title} disabled={disabled}
      onClick={onPress}>{text}</button>
  );
}
