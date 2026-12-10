import { effect } from "@preact/signals-core";
import { show } from "../../../testing/page.tsx";
import { LiveContext, type LiveUI } from "../context.ts";
import { createLive } from "../../../../state/live.ts";
import { MusicSession } from "../../../../music-logic/session/session.ts";
import { action, sw, rule, setState } from "../../../../../test/helpers/music-fixtures.js";
import { FakeHost } from "../../../../../test/helpers/music-session-host.js";
import { Pathbuilder } from "./Pathbuilder.tsx";
import type { Nodes } from "../../../../audio/wwise.ts";
import type { Segment } from "../../../../../types/catalog.d.ts";

const ids = [11, 12, 13, 14];
const rules = [
  rule(-1, "ExitMarker"),
  { ...rule(12, "ExitMarker"), srcID: 11 },
  { ...rule(13, "ExitMarker"), srcID: 12 },
];
const nodes = {
  1: { type: "CAkEvent", actions: [2, 3] },
  2: action("CAkActionPlay", { idExt: 10 }),
  3: setState(8, 11),
  10: sw(
    [[8, "State"]],
    ids.map((id) => [id, id]),
    rules,
  ),
  ...Object.fromEntries(ids.map((id) => [id, { type: "CAkMusicSegment", parent: [10] }])),
} as unknown as Nodes;
const segments = new Map(
  ids.map((id) => [
    id,
    { id, durationMs: 60000, tracks: [{ id: id + 100, clips: [{ sourceID: 1, trackID: 0 }] }] } as Segment,
  ]),
);
const names = new Map([
  [10, "Mission"],
  [11, "Arrival"],
  [12, "Relays " + "Long music title ".repeat(9)],
  [13, "Escort"],
  [14, "Elsewhere"],
]);
const session = new MusicSession({
  host: new FakeHost() as never,
  nodes,
  events: [{ id: 1, name: "Play_Global_Music" }],
  segments,
  media: { 1: { audio: "tone" } as never },
  label: (id) => names.get(id)!,
});
session.musicRoot = 10;
session.startEvent = 1;
session.baseline = { groups: { 8: 11 }, parameters: {} };
const live = createLive({
  catalog: "pathbuilder",
  getSession: () => session,
  onStatus: () => {},
  setInterval: () => 0,
});
live.pathbuilder.open.value = true;
const ui = { live, removals: { armed: { peek: () => null } }, moving: () => ({ current: 0 }) } as unknown as LiveUI;
function Fixture() {
  return <LiveContext.Provider value={ui}>{live.pathbuilder.open.value && <Pathbuilder />}</LiveContext.Provider>;
}
void session.begin().then(() => {
  live.sync();
  effect(() => {
    void live.news.value;
    live.sync();
  });
  show(<Fixture />);
});
