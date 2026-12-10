// R: a layer's gain, set by the listener, back under the game's control.
// Shown only while the listener has set it.
import { buttonProps } from "../../../../../primitives/Button/Button.tsx";
import * as styles from "./ReleaseButton.module.css";

export function ReleaseButton({ label, shown, onRelease }: { label: string; shown: boolean; onRelease: () => void }) {
  const title = "Return " + label + " gain to game control";
  return <button {...buttonProps({ class: styles.root })} title={title} aria-label={title} hidden={!shown} onClick={onRelease}>R</button>;
}
