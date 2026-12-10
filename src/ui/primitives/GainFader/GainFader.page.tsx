import { show, record } from "../../testing/page.tsx";
import { GainFader } from "./GainFader.tsx";

declare global { interface Window { applied: { db: number; manual: boolean; setting: number } } }
window.applied = { db: -6, manual: false, setting: -6 };
const level = record("level"), commit = record("commit"), reset = record("reset");
show(
  <div style="display: flex; flex-direction: column; gap: 20px; width: 300px">
    <div role="group" aria-label="Bass"><GainFader label="Bass" level={-6} base={-6} resettable onLevel={level} onCommit={commit} onReset={reset} /></div>
    <div role="group" aria-label="Drums"><GainFader label="Drums" level={-6} base={-6} onLevel={record("drums")} onCommit={record("drums commit")} /></div>
    <div role="group" aria-label="Pads"><GainFader label="Pads" level={-6} base={-6} resettable onLevel={record("pads")} read={() => window.applied} /></div>
  </div>,
);
