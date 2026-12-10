import { show, record } from "../../testing/page.tsx";
import { SeekBar } from "./SeekBar.tsx";
import "./SeekBar.css";

declare global { interface Window { first: { position: number; duration: number }; second: { position: number; duration: number } } }
window.first = { position: 2, duration: 60 };
window.second = { position: 3, duration: 90 };
show(
  <div style="display: flex; gap: 8px; width: 600px">
    <SeekBar label="First" read={() => window.first} onSeek={record("first")} />
    <SeekBar label="Second" read={() => window.second} onSeek={record("second")} wrap="live-seek-wrap">
      <span role="img" aria-label="Cue marker" />
    </SeekBar>
  </div>,
);
