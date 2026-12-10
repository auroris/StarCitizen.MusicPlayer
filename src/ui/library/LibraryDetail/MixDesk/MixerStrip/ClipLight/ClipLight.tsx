// The master's clip light: lit on each frame either channel peaks.
import { useRef } from "preact/hooks";
import { useFrame } from "../../../../../use-frame.ts";

export function ClipLight({ clipped }: { clipped: () => boolean }) {
  const light = useRef<HTMLSpanElement>(null);
  useFrame(() => {
    const over = clipped();
    light.current?.toggleAttribute("data-over", over);
    light.current?.classList.toggle("over", over);
  });
  return <span ref={light} id="clip-light" class="clip-light">CLIP</span>;
}
