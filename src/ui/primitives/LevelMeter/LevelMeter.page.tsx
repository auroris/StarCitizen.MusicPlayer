import { show } from "../../testing/page.tsx";
import { LevelMeter } from "./LevelMeter.tsx";
import "./LevelMeter.css";

declare global { interface Window { peak: number } }
window.peak = 0;
show(<div class="meters"><LevelMeter label="Bass level" peak={() => window.peak} /></div>);
