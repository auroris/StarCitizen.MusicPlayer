// A level meter: `peak()` is read on each frame and written to the fill.
import { useRef } from "preact/hooks";
import { useFrame } from "../../use-frame.ts";
import { paintMeter } from "./model.ts";

export function LevelMeter({ label, peak }: { label: string; peak: () => number }) {
  const fill = useRef<HTMLDivElement | null>(null);
  useFrame(() => fill.current && paintMeter(fill.current, peak()));
  return (
    <div class="meter-col">
      <div class="meter-fill" aria-label={label} ref={fill} />
    </div>
  );
}
