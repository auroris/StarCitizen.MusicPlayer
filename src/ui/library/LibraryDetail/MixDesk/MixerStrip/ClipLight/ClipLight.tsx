// The master's clip light: lit on each frame either channel peaks.
import { useRef } from "preact/hooks";
import { useFrame } from "../../../../../use-frame.ts";
import * as styles from "./ClipLight.module.css";

export function ClipLight({ clipped }: { clipped: () => boolean }) {
  const light = useRef<HTMLSpanElement>(null);
  useFrame(() => light.current?.toggleAttribute("data-over", clipped()));
  return <span ref={light} class={styles.root}>CLIP</span>;
}
