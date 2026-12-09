// The game state of a made-up segment with one state group and one game
// parameter, its sync kept the way the player keeps it. `window.actual`
// sets where the music is on the parameter's rail.
import { signal } from "@preact/signals";
import { show, record } from "../../../testing/page.tsx";
import type { PlayableSegment } from "../../../../../types/player.d.ts";
import type { GameSync, Nodes } from "../../../../audio/wwise.ts";
import { GameState } from "./GameState.tsx";
import "../../../styles/index.css";

declare global { interface Window { actual: number; custom: typeof custom; canPlay: typeof canPlay } }
window.actual = 50;
const segment = { id: 7, tracks: [{ id: 1, clips: [] }, { id: 2, clips: [] }] } as unknown as PlayableSegment;
const nodes = {
  1: { SwitchParams: { uGroupID: 100, arSwitchAssoc: [101, 102], uDefaultSwitch: 0 } },
  2: { SwitchParams: { uGroupID: 200 } },
} as unknown as Nodes;
const settings = {
  names: { 100: "Combat_State", 101: "Calm", 102: "Combat", 200: "Danger", 300: "Docked" },
  switchGroups: { 200: { parameter: 200, points: [[0, 1], [100, 2]] } },
} as never;
const sync = signal<GameSync>({ groups: { 100: 101 }, parameters: { 200: 50 } });
const custom = signal(false), canPlay = signal(true);
Object.assign(window, { custom, canPlay });
const changed = record("change"), reset = record("reset");
const Fixture = () => (
  <GameState segment={segment} nodes={nodes} settings={settings} sync={sync.value} custom={custom.value}
    baseline={{ groups: { 100: 102 }, parameters: {} }}
    read={(id) => ({ value: sync.value.parameters?.[id] ?? 0, actual: window.actual })}
    onChange={(next) => { changed(next); sync.value = next; }} onReset={(start) => { reset(start); sync.value = start; }}
    playInMusicLogic={{ can: () => canPlay.value, onPlay: () => record("play")() }} />
);
show(<Fixture />);
