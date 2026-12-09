// Music Logic over a live store whose session is a fixture: window.structure
// is what the session shows, window.publish() publishes it after a change,
// window.trial is what trying a removal answers. Every action is recorded;
// the page's keys go to Music Logic as they do in the app.
import { show, record } from "../../testing/page.tsx";
import { createLive } from "../../../state/live.ts";
import { createRemovals } from "../removal.ts";
import { liveKeys } from "../keys.ts";
import { MusicLogic } from "./MusicLogic.tsx";
import type { LiveStructure, RemovalTrial } from "../../../../types/live.d.ts";
import type { liveViewHandlers } from "../setup.ts";
import "../../styles/index.css";

declare global { interface Window { structure: LiveStructure; publish(): void; trial: RemovalTrial; saved: Map<string, string> } }
// A bare page has no localStorage: what is remembered is kept here.
window.saved = new Map();
const storage = { getItem: (k: string) => window.saved.get(k) ?? null, setItem: (k: string, v: string) => void window.saved.set(k, v) } as Storage;

const entry = (id: string, index: number, offset: number, extra: object) => ({
  id, name: "Piece " + id, path: ["Music", "Piece " + id], duration: 10, entry: 1, exit: 9, offset, state: index ? "current" : "past",
  fading: false, inLibrary: true, history: [], layers: { total: 2, audible: 1 }, options: [], selected: null,
  isDefault: false, locked: false, waiting: false, points: { at: [3, 6], anywhere: false }, landings: [], ...extra,
});
const need = (group: number, name: string, valueName: string) => ({ group, name, value: 1, valueName });
window.structure = {
  phase: "paused", starting: false, startEvents: [{ id: 1, name: "Start" }], startEvent: 1, inputTiming: "now", warning: null,
  audition: null, canUndo: true, canRedo: false, logKey: "1:4:1", nextTrackName: null, canDownload: true, busy: null,
  current: { index: 1, name: "Piece b", duration: 10 }, timeline: { duration: 20, marks: [8] },
  conditions: [
    { id: 7, name: "Mission", value: 99, valueName: "Escort", relevant: true, waiting: false, options: [{ id: 1, name: "Combat" }] },
    { id: 8, name: "Place", value: "", valueName: "", relevant: false, waiting: false, options: [{ id: 2, name: "Hangar" }] },
  ],
  parameters: [{ id: 9, name: "Danger", min: 0, max: 1, value: 0.5, initial: 0, waiting: false }],
  entries: [
    entry("a", 0, 0, { history: [{ at: 2, text: "You set · Mission A → B", kind: "input", input: 7, commands: [3] }] }),
    entry("b", 1, 8, {
      history: [
        { at: 1, text: "Game · Mission B → C", kind: "game", input: 7 },
        { at: 4, text: "Transition to C · Next Bar", kind: "transition", when: 5 },
        { at: 5, text: "Logic timer · Timer", kind: "logic" },
        { at: 6, text: "Chosen: Situation: Battle", kind: "pick", entry: 1, option: "G=B", commands: [4] },
      ],
      selected: "cont",
      options: [
        { id: "cont", kind: "own", label: "Continue", detail: "" },
        { id: "fin", kind: "own", label: "Finish", detail: "" },
        { id: "G=B", kind: "input", label: "Situation: Battle", detail: "", music: "Battle", needs: [need(7, "Mission", "Combat")], status: "Unheard music", sync: "at the next bar" },
        { id: "G=C", kind: "input", label: "Situation: Calm", detail: "", music: "Calm", needs: [need(8, "Place", "Hangar")], status: "Heard before" },
        { id: "M=A", kind: "input", label: "Mode: Arena", detail: "", music: "Arena", needs: [need(7, "Mission", "Arena")], elsewhere: true },
      ],
    }),
  ],
} as unknown as LiveStructure;
window.trial = { substantial: false, note: "", dropped: 0 };

const live = createLive({ catalog: "fixture", storage, getSession: () => ({}) as never, onStatus: record("status"), setInterval: () => 0, describe: () => structuredClone(window.structure) });
window.publish = live.sync;
const names = ["onBegin", "onPlayPause", "onStop", "onReset", "onSaveLog", "onLoadLog", "onDownload", "onSeek", "onSeekLog", "onChoose", "onPoint",
  "onAudition", "onConsider", "onOpenInLibrary", "onCondition", "onParameter", "onUndo", "onRedo", "onRemove", "onCancelHeld", "onInputTiming", "onStartEvent"];
const handlers = Object.fromEntries(names.map((name) => [name, record(name)])) as unknown as ReturnType<typeof liveViewHandlers>;
handlers.onTrial = (line) => (record("onTrial")(line.text), window.trial);
const removals = createRemovals({ trial: handlers.onTrial, remove: handlers.onRemove, cancelHeld: handlers.onCancelHeld, logKey: () => window.structure.logKey });
const keys = liveKeys({ live, handlers, removals });
addEventListener("keydown", (event: KeyboardEvent) => keys(event, { dialogOpen: false, typing: false }));
live.sync();
const moving = () => ({ entries: { a: 10, b: 2 }, current: 2, timeline: 10, parameters: { 9: 0.25 } });
// In a box of its own: the page hides a #live directly in #root while the Library shows.
show(<div><section id="live" aria-label="Music Logic"><MusicLogic live={live} handlers={handlers} moving={moving} removals={removals} /></section></div>);
