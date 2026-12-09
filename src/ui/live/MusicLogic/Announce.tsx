// Says "Now playing: …" to screen readers each time another piece plays.
import { useRef } from "preact/hooks";
import { useLive } from "./context.ts";

export function Announce() {
  const { live } = useLive();
  const current = live.structure.field("current").value ?? null,
    phase = live.structure.field("phase").value;
  const said = useRef({ key: "", text: "" });
  const key = current && phase !== "setup" ? current.index + "|" + current.name : "";
  if (key !== said.current.key) said.current = { key, text: current ? "Now playing: " + current.name : said.current.text };
  return <div class="live-announce" aria-live="polite">{said.current.text}</div>;
}
