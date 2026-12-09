import { show, record } from "../../../testing/page.tsx";
import { BuildLabel } from "./BuildLabel.tsx";
import "./BuildLabel.css";

show(
  <>
    <p><BuildLabel text="LIVE / 4.1" onOpen={record("open")} /></p>
    <p class="busy"><BuildLabel text="PTU / 4.2" onOpen={record("busy")} disabled /></p>
    <p class="plain"><BuildLabel text="Data.p4k" onOpen={null} /></p>
  </>,
);
