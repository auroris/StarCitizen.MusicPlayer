// The track list on 3,000 made-up cues, the size of a real catalog, with a
// comparison that marks some of them.
import "../../styles/index.css";
import { signal } from "@preact/signals";
import { show } from "../../testing/page.tsx";
import { AppContext } from "../../app-context.ts";
import { createAppState } from "../../../state/app-state.ts";
import type { LibraryCue } from "../../../catalog/library.ts";
import { TrackList } from "./TrackList.tsx";
import { Sidebar } from "../../shell/Workspace/Sidebar/Sidebar.tsx";

const places = ["Nyx", "Pyro", "Stanton", "Castra"];
const cues = Array.from({ length: 3000 }, (_, i) => ({
  id: "cue" + i, name: "MUS_" + places[i % 4] + "_Track_" + i, locations: new Set([places[i % 4]]),
  choices: i % 7 ? ["a"] : ["a", "b"],
})) as unknown as LibraryCue[];
const state = createAppState({ host: { kind: "server", loadCatalog: () => new Promise(() => {}) } });
state.catalog.data.cues = cues;
state.catalog.loaded({ version: "TEST" });
state.browse.compare(new Map([["cue5", { newCue: true, recordings: [] }], ["cue9", { newCue: false, recordings: [1, 2] }]]), "LIVE / 1");
const selected = signal<LibraryCue | undefined>(undefined);
declare global { interface Window { state: typeof state; picks: string[]; collapsed: number; plays: number } }
Object.assign(window, { state, picks: [], collapsed: 0, plays: 0 });
show(
  <AppContext.Provider value={state}>
    <Sidebar side="tracks" style={{ height: "600px", width: "260px" }}>
      <div style="display: contents">
        <TrackList selected={selected} onPick={(cue) => { window.picks.push(String(cue.id)); selected.value = cue; }}
          onPlay={() => window.plays++} onCollapse={() => window.collapsed++} />
      </div>
    </Sidebar>
  </AppContext.Provider>,
);
