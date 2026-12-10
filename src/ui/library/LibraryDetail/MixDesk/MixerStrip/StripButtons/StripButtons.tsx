// A layer's mute and solo buttons, lit while on.
import { Button } from "../../../../../primitives/Button/Button.tsx";
import * as styles from "./StripButtons.module.css";

export function StripButtons({ label, muted, solo, onMute, onSolo }: {
  label: string; muted: boolean; solo: boolean; onMute: () => void; onSolo: () => void;
}) {
  const toggle = (text: string, full: string, on: boolean, action: () => void, kind: "mute" | "solo") => (
    <Button class={styles.toggle} data-kind={kind} title={label + " " + full} aria-label={label + " " + full}
      active={on} onClick={action}>{text}</Button>
  );
  return (
    <div class={styles.root}>
      {toggle("M", "Mute", muted, onMute, "mute")}
      {toggle("S", "Solo", solo, onSolo, "solo")}
    </div>
  );
}
