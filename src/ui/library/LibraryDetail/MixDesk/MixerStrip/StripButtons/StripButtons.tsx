// A layer's mute and solo buttons, lit while on.
export function StripButtons({ label, muted, solo, onMute, onSolo }: {
  label: string; muted: boolean; solo: boolean; onMute: () => void; onSolo: () => void;
}) {
  const toggle = (text: string, full: string, on: boolean, action: () => void, cls: string) => (
    <button type="button" class={cls + (on ? " on" : "")} title={label + " " + full} aria-label={label + " " + full}
      aria-pressed={on ? "true" : "false"} onClick={action}>{text}</button>
  );
  return (
    <div class="strip-buttons">
      {toggle("M", "Mute", muted, onMute, "btn-mute")}
      {toggle("S", "Solo", solo, onSolo, "btn-solo")}
    </div>
  );
}
