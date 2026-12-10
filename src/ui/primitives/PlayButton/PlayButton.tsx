// The play button: its text says what a press does; `loading` shows the
// spinner while playback starts.
import { buttonProps } from "../Button/Button.tsx";
import * as styles from "./PlayButton.module.css";

export function PlayButton({ text, title, disabled = false, loading = false, onPress }: {
  text: string; title: string; disabled?: boolean; loading?: boolean; onPress: () => void;
}) {
  return (
    <button {...buttonProps({ class: styles.root, variant: "primary" })} aria-busy={loading || undefined} title={title} disabled={disabled}
      onClick={onPress}>{text}</button>
  );
}
