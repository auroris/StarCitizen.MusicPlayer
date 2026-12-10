// The transport for a made-up track, its state set from the spec through
// `window.transport`.
import { signal } from "@preact/signals";
import { show, record } from "../../../testing/page.tsx";
import type { LibraryCue } from "../../../../catalog/library.ts";
import { Transport } from "./Transport.tsx";
import "../../../styles/index.css";

const state = signal({ hasSegment: true, audioAvailable: true, running: true, looping: false, auditioning: false, position: 30, duration: 90 });
declare global { interface Window { transport: typeof state } }
window.transport = state;
const cue = { name: "MUS_Nyx", locations: new Set(["Nyx", "Delamar"]) } as unknown as LibraryCue;
const Fixture = () => {
  const s = state.value;
  return (
    <main data-sidebar-collapsed="" style="display: block">
      <Transport cue={cue} hasSegment={s.hasSegment} audioAvailable={s.audioAvailable} running={s.running} looping={s.looping}
        auditioning={s.auditioning} read={() => ({ position: state.value.position, duration: state.value.duration })}
        onShowTracks={() => record("tracks")()} onToggle={() => record("toggle")()} onStop={() => record("stop")()}
        onSeek={record("seek")} onDownload={() => record("download")()} />
    </main>
  );
};
show(<Fixture />);
