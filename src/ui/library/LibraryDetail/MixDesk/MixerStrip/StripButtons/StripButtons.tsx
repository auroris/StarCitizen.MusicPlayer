// A layer's mute and solo buttons, lit while on.
import { buttonProps } from "../../../../../primitives/Button/Button.tsx";
import * as styles from "./StripButtons.module.css";

export function StripButtons({ label, muted, solo, onMute, onSolo }: {
  label: string; muted: boolean; solo: boolean; onMute: () => void; onSolo: () => void;
}) {
  const toggle = (text: string, full: string, on: boolean, action: () => void, kind: "mute" | "solo") => (
    <button {...buttonProps({ class: styles.toggle, active: on })} data-kind={kind} title={label + " " + full} aria-label={label + " " + full} onClick={action}>{text}</button>
  );
  return (
    <div class={styles.root}>
      {toggle("M", "Mute", muted, onMute, "mute")}
      {toggle("S", "Solo", solo, onSolo, "solo")}
    </div>
  );
}
