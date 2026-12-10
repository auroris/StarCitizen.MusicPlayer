// The timeline of a made-up 8 s segment: one layer with two takes, the
// first playing a 4 s clip at 2 s from a recording that loops. `window.at`
// is where the music is.
import "../../../styles/index.css";
import { signal } from "@preact/signals";
import { show, record } from "../../../testing/page.tsx";
import type { PlayableSegment } from "../../../../../types/player.d.ts";
import { Timeline } from "./Timeline.tsx";

declare global { interface Window { at: number } }
window.at = 4;
const clip = (trackID: number, sourceID: number) => ({ trackID, sourceID, fPlayAt: 2000, fBeginTrimOffset: 0, fEndTrimOffset: 0, fSrcDuration: 4000 });
const segment = { durationMs: 8000, tracks: [{ id: 1, clips: [clip(7, 42), clip(8, 43)] }] } as unknown as PlayableSegment;
const media = { 42: { audio: "audio/42.wav", channels: 6, loopingInfo: {} }, 43: { audio: "audio/43.wav" } } as never;
const open = signal(true);
const Fixture = () => (
  <div style="width: 600px">
    <Timeline segment={segment} media={media} variants={{ 1: 7 }} audioAvailable open={open.value} position={() => window.at}
      onToggleOpen={(next) => { record("open")(next); open.value = next; }} onSeek={record("seek")}
      onListen={record("listen")} onLoop={record("loop")} onExport={record("export")} />
  </div>
);
show(<Fixture />);
