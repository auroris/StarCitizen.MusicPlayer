// Says "Now playing: …" to screen readers each time another piece plays.
import { useRef } from "preact/hooks";
import { useLive } from "../context.ts";
import * as styles from "./Announce.module.css";

export function Announce({ class: placement }: { class: string }) {
  const { live } = useLive();
  const current = live.structure.field("current").value ?? null,
    phase = live.structure.field("phase").value;
  const said = useRef({ key: "", text: "" });
  const key = current && phase !== "setup" ? current.index + "|" + current.name : "";
  if (key !== said.current.key) said.current = { key, text: current ? "Now playing: " + current.name : said.current.text };
  return <div class={[styles.root, placement].join(" ")} aria-live="polite">{said.current.text}</div>;
}
