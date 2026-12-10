import type { Catalog, ClipAutomation, GameSyncSettings, Segment, WwiseObject } from "./catalog.d.ts";
import type { Fader, GameSync, ParamPoint } from "../src/audio/wwise.ts";
import type { Stream } from "../src/audio/recordings.ts";
import type { timing, analyser } from "../src/audio/engine-levels.ts";
import type { Swap, clipWindow } from "../src/audio/engine-policy.ts";

export type PlayableSegment = Omit<Segment, "id"> & { id: number | string };

export type Mix = {
  custom?: boolean;
  takes?: Record<number, number>;
  levels?: Record<number, number>;
  mutes?: number[];
  solos?: number[];
  master?: number;
};

export interface Draft {
  custom: boolean;
  takes: Record<number, number>;
  levels: Record<number, number>;
  mutes: number[];
  master: number;
}
export type Takes = Record<number, number>;
export type ClipWindow = ReturnType<typeof clipWindow>;

export type Layer = {
  input: GainNode;
  automatic: GainNode;
  out: AudioNode;
  overridden?: boolean;
};

export type PreparedClip = ReturnType<typeof timing> & {
  track: number;
  take: number;
  path: string;
  stream: Stream;
  envelopes: ClipAutomation[];
  sweeps: Record<string, ClipAutomation | undefined>;
};

export interface Prepared {
  segment: PlayableSegment;
  takes: Takes;
  clips: PreparedClip[];
  subTracks?: Map<string, Prepared | null>;
}

export type Effect = { key: string; fx: WwiseObject };
export type EffectParameter = {
  param: AudioParam;
  value: (sync: GameSync, settings: GameSyncSettings) => number;
};
export type Modulation = { sources: OscillatorNode[]; swings: (GainNode | null)[] };
export type EffectOptions = {
  shared?: (key: string, make: () => Modulation) => Modulation;
  start?: number;
  end?: number;
};
export type Filter = {
  param: AudioParam;
  moves: boolean;
  name: string;
  chain: number[];
  automation?: ClipAutomation;
  when: number;
  skip: number;
  offset: number;
};
export type Automation = Filter | { param: AudioParam; moves: boolean; effect: EffectParameter };
type ShownClip = { start: number; end: number; gains: AudioParam[] };

export type Feed = {
  stream: Stream;
  clip: PreparedClip;
  w: ClipWindow;
  when: number;
  cursor: number;
  into: AudioNode;
  nodes?: AudioNode[];
  sources: AudioBufferSourceNode[];
  filters: Automation[];
  shown: ShownClip;
  frame?: number | null;
};

export type Stretch = {
  track: number;
  take: number;
  from: number;
  until: number;
  gain: ParamPoint[];
};

export interface Voice {
  id: number | string;
  segment: PlayableSegment;
  start: number;
  offset: number;
  end: number;
  master: GainNode;
  volume: GainNode;
  systemBus: GainNode;
  prepared: Prepared;
  mix: Mix;
  inherited: number;
  offsets: Record<number, Record<string, number>>;
  faders: Map<number, Fader>;
  stateFaders: Map<number, Fader>;
  meters: Map<number, ReturnType<typeof analyser>>;
  clipGains: Map<number, ShownClip[]>;
  filters: Automation[];
  modulation: Map<string, Modulation>;
  sources: AudioBufferSourceNode[];
  feeds: Feed[];
  layers: Map<number, Layer>;
  switched: Set<number>;
  takeGains: Map<string, { node: GainNode; stamp: string }>;
  stretches: Map<string, Stretch & { feeds: Feed[] }>;
  swaps: Swap[];
}

export interface LoopVoice {
  sources: AudioBufferSourceNode[];
  master: GainNode;
  start: number;
  end: number;
  duration: number;
}

export type MixContext = {
  nodes: Catalog["objects"];
  settings: GameSyncSettings;
  now: number;
};
