import type { MusicEngine, LoggedCommand } from "../src/music-logic/engine/engine.ts";
import type { Catalog } from "../src/music-logic/engine/catalog.ts";
import type { choices } from "../src/music-logic/advisor.ts";
import type { GameSync } from "../src/audio/wwise.ts";
import type { SyncState } from "../src/music-logic/session/sync.ts";
import type { leaveBy } from "../src/music-logic/session/points.ts";

export type { LoggedCommand };
export type RecordedVoice = ReturnType<MusicEngine["voices"]>[number];
export type SessionMark = { at: number; entry: number; id: string; resume?: boolean; carried?: boolean; command?: number };
export type Handoff = { at: number; entered: number; segment?: number };
export type Layers = { total: number; audible: number };
export interface SavedLog {
  version: 2;
  seed: number;
  startEvent: number;
  chosen: SyncState;
  head: number;
  commands: LoggedCommand[];
  marks: SessionMark[];
  layers: [number, number, number][];
  handoff: Handoff | null;
  gameVersion?: string;
  engine?: number;
  carries?: boolean;
}

export interface HistoryLine {
  at: number;
  text: string;
  kind: string;
  when?: number;
  input?: number;
  gesture?: number;
  entry?: number;
  option?: string;
  mark?: number;
  required?: "open" | "locked";
  commands?: number[];
  remarks?: string;
  said?: string;
  times?: number;
}

export type Destination = ReturnType<typeof choices>[number] & {
  file?: ReturnType<Catalog["fileChoices"]>[number] & { root: number };
};
export type RankedChoice = Destination & {
  rank: number;
  leave: ReturnType<typeof leaveBy>;
  historyLabel: string;
  previous: boolean;
  sameMusic: boolean;
};

export interface SessionEntry {
  id: string;
  index: number;
  segmentId: number;
  target: number | null;
  name: string;
  path: string[];
  duration: number;
  entry: number;
  exit: number;
  origin: number;
  enteredAt: number;
  voice: string;
  records: Map<string, RecordedVoice>;
  choices: Map<string, RankedChoice>;
  options: import('./live.d.ts').LiveOption[];
  shortlist: RankedChoice[];
  rankedFor: string | null;
  taken: string | null;
  points: { anywhere: boolean; at: number[] } | null;
  repeats: boolean;
  record: { sync: SyncState; takes: RecordedVoice["takes"] };
  history: HistoryLine[];
  changes: { at: number; sync: GameSync }[];
  pick: string | null;
  picked: boolean;
  playedOut: boolean;
  layers?: Layers;
  endPos?: number;
  leaveAt?: number | null;
  stoppedAt?: number;
  siblings?: boolean;
}
