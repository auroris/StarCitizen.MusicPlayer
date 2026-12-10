// A layer's mute and solo buttons, lit while on.
import { Button } from "../../../../../primitives/Button/Button.tsx";

export function StripButtons({ label, muted, solo, onMute, onSolo }: {
  label: string; muted: boolean; solo: boolean; onMute: () => void; onSolo: () => void;
}) {
  const toggle = (text: string, full: string, on: boolean, action: () => void, cls: string) => (
    <Button class={cls} title={label + " " + full} aria-label={label + " " + full}
      active={on} onClick={action}>{text}</Button>
  );
  return (
    <div class="strip-buttons">
      {toggle("M", "Mute", muted, onMute, "btn-mute")}
      {toggle("S", "Solo", solo, onSolo, "btn-solo")}
    </div>
  );
}
