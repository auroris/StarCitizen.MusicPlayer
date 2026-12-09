// The music index: the snapshot file the player loads, and the catalog the
// extractor writes into it (extractor/catalog.js buildCatalogAsync). These
// types are only for the type checker (`npm run typecheck`); nothing imports
// them at run time.
//
// Catalog format version 1 keeps the bank's numbers as decimal text, the way
// wwiser printed them (extractor/bank-reader.js Reader.fields). Two aliases
// name that text, so moving the catalog to real numbers is a change to these
// two lines, after which the checker lists every place that still treats
// them as text.

/** A Wwise object, event, state, switch, game parameter or recording id:
 * unsigned 32-bit, in decimal; "-1" stands for 0xFFFFFFFF and "0" for none. */
export type Id = string;
/** A number from a bank as decimal text: integers as "12", floats as "1.0",
 * "-0.0" or "1e-05" (bank-reader.js floating). */
export type Decimal = string;

/** One value, or several. The extractor stores a list of one as the item
 * alone (bank-reader.js singleton); read it with list() (public/wwise.js). */
export type OneOrMany<T> = T | T[];

/** An enum field: the stored value and Wwise's name for it ("?" when unknown). */
export interface Enum<Label extends string = string> {
  value: Decimal;
  label: Label;
}

// ── Snapshot ─────────────────────────────────────────────────────────────

/** What a saved or published index says of the archive it was made from
 * (public/index-snapshot.js). Layout 10 and later name it by size, file
 * count and directory length; earlier layouts by size and the hash of its
 * tail. */
export interface ArchiveIdentity {
  layout: number;
  /** The game build's id (build_manifest.id), when known. */
  build: string | number | null;
  size: number;
  files?: number;
  directorySize?: number;
  /** Layouts before 10: SHA-256 of the archive's tail. */
  hash?: string;
  /** SHA-256 of the whole central directory (older indexes only). */
  directory?: string;
  /** SHA-256 of the music the index found (extractor/music-fingerprint.js). */
  music?: string;
}

export interface Snapshot {
  format: "sc-music-index";
  version: 1;
  archive: ArchiveIdentity;
  /** "LIVE", "PTU" and so on. */
  channel: string;
  catalog: Catalog;
}

// ── Catalog ──────────────────────────────────────────────────────────────

export interface Catalog {
  /** The game's version text, such as "4.10.201.48085". */
  build: string | null;
  events: CatalogEvent[];
  /** Every Wwise object the music reaches, by id. */
  objects: Record<Id, WwiseObject>;
  segments: Segment[];
  /** Each recording's audio, by recording id. */
  media: Record<Id, Media>;
  /** Where each audio file sits in the archive, by audio path. */
  entries: Record<string, ArchiveEntry>;
  gameSync: GameSyncSettings;
}

/** A game audio trigger and what playing it reaches (cue-graph.js
 * assembleCues), or a standalone recording such as a jukebox track
 * (discovery.js), which has `audio` and `source` instead. */
export interface CatalogEvent {
  id: Id;
  name: string;
  bindings?: EventBinding[];
  actions?: EventAction[];
  /** Recording ids the event's Play actions reach, sorted. */
  directMedia?: Id[];
  conditionalBranches?: ConditionalBranch[];
  stingers?: EventStinger[];
  /** Standalone recordings only: the audio path in `entries`. */
  audio?: string;
  /** Standalone recordings only: the file in the archive. */
  source?: string;
}

/** Where the game's audio XML names the event. */
export interface EventBinding {
  name: string;
  atl: string;
  path: string;
  /** The XML file it was found in. */
  source: string;
}

/** An event's action, with the fields of its CAkAction* object's `action`. */
export interface EventAction extends Partial<ActionFields> {
  id: Id;
  /** The action object's type, or "unresolved" when no bank holds it. */
  type: ActionType | "unresolved";
}

/** A switch container's path that a state or switch the event sets selects. */
export interface ConditionalBranch {
  container: Id;
  node: Id;
  /** [group, value] pairs the path needs. */
  conditions: [Id, Id][];
}

export interface EventStinger extends Stinger {
  /** The music container the stinger belongs to. */
  container: Id;
}

/** A music segment as the player plays it, with its tracks' clips. */
export interface Segment {
  id: Id;
  bank: string;
  /** Number(fDuration): one of the few fields already a number. */
  durationMs: number;
  markers: { AkMusicMarkerWwise?: OneOrMany<Marker> };
  tracks: SegmentTrack[];
}

export interface SegmentTrack {
  id: Id;
  trackType: Enum<"Normal" | "Random" | "Sequence" | "Switch" | "?"> | null;
  clips: Clip[];
}

/** AkTrackSrcInfo: one recording placed on a track, times in milliseconds. */
export interface Clip {
  trackID: Decimal;
  sourceID: Id;
  cacheID: Id;
  eventID: Id;
  fPlayAt: Decimal;
  fBeginTrimOffset: Decimal;
  fEndTrimOffset: Decimal;
  fSrcDuration: Decimal;
  /** Set by the player when it resolves the clip's recording. */
  audio?: string;
}

export interface Marker {
  id: Id;
  fPosition: Decimal;
  pMarkerName: string;
}

/** A recording's format, from its head (extractor/recordings.js). */
export interface Media {
  audio: string;
  channels: number;
  sampleRate: number;
  durationSeconds: number;
  /** Loop points in samples, end exclusive. */
  loopingInfo: { start: number; end: number } | null;
  /** WAVEFORMATEXTENSIBLE speaker mask, for more than two channels. */
  channelLayout?: number;
  silent?: true;
}

/** An archive entry (extractor/archive.js descriptor). */
export interface ArchiveEntry {
  offset: number;
  packed: number;
  size: number;
  method: number;
  encrypted: boolean;
  /** A recording held inside a bank: its bytes within the entry. */
  start?: number;
  length?: number;
}

/** Init.bnk's project settings and the names of ids (bank-settings.js). */
export interface GameSyncSettings {
  stateGroups: Record<Id, StateGroupSettings>;
  /** Switch groups driven by a game parameter. */
  switchGroups: Record<Id, SwitchGroupSettings>;
  /** Each game parameter's default value. */
  parameters: Record<Id, number>;
  /** Readable names for ids, from the game's audio XML. */
  names: Record<Id, string>;
  ramps?: Record<Id, ParameterRamp>;
}

export interface StateGroupSettings {
  transitionMs: number;
  /** [from state, to state, milliseconds]. */
  transitions: [Id, Id, number][];
}

export interface SwitchGroupSettings {
  parameter: Id;
  /** [parameter value, switch]: the switch from that value upwards. */
  points: [number, Id][];
}

export interface ParameterRamp {
  type: "SlewRate" | "FilteringOverTime";
  up: number;
  down: number;
}

// ── Wwise objects ────────────────────────────────────────────────────────
// The HIRC objects the catalog keeps, under wwiser's names for their fields
// (extractor/bank-objects.js, bank-blocks.js, bank-music.js).

export type ActionType =
  | "CAkActionStop" | "CAkActionPause" | "CAkActionResume" | "CAkActionPlay"
  | "CAkActionSetState" | "CAkActionSetGameParameter" | "CAkActionSetSwitch"
  | "CAkActionSeek" | "CAkActionPlayEvent" | "CAkActionTrigger"
  | `CAkAction${number}`;

export type NodeType =
  | "CAkSound" | "CAkRanSeqCntr" | "CAkSwitchCntr" | "CAkActorMixer" | "CAkLayerCntr"
  | "CAkMusicSegment" | "CAkMusicTrack" | "CAkMusicSwitchCntr" | "CAkMusicRanSeqCntr";

export type WwiseObject = EventObject | ActionObject | AudioNode | AttenuationObject | EffectObject;

interface ObjectBase {
  /** The soundbank's name, without folder or extension. */
  bank: string;
}

export interface EventObject extends ObjectBase {
  type: "CAkEvent";
  actions?: Id[];
}

export interface ActionObject extends ObjectBase {
  type: ActionType;
  action: ActionFields;
  pProps?: PropBundles;
}

/** An action's own fields; which are present depends on its type. */
export interface ActionFields {
  /** The object, event or trigger the action targets. */
  idExt: Id;
  eFadeCurve?: Enum;
  ulStateGroupID?: Id;
  ulTargetStateID?: Id;
  ulSwitchGroupID?: Id;
  ulSwitchStateID?: Id;
  bBypassTransition?: Decimal;
  eValueMeaning?: Enum<"Default" | "Independent" | "Offset" | "?">;
  base?: Decimal;
  min?: Decimal;
  max?: Decimal;
}

/** Any object of the actor-mixer or music hierarchy. Fields a type never
 * has are absent; NodeBaseParams (bank-blocks.js base) gives every one
 * `parent` and may give the property, state, curve and effect blocks. */
export interface AudioNode extends ObjectBase {
  type: NodeType;
  /** The one parent, as a list (wwiser's shape). */
  parent?: [Id];
  /** Recording ids: a sound's source, a track's sources and clips. */
  media?: Id[];
  eVirtualQueueBehavior?: Enum;
  pProps?: PropBundles;
  pStateChunks?: { AkStateGroupChunk: OneOrMany<StateGroupChunk> };
  pRTPCMgr?: OneOrMany<RtpcManager>;
  NodeInitialFxParams?: FxParams;
  // Containers
  Children?: { ulNumChilds: Decimal; ulChildID?: OneOrMany<Id> };
  children?: Id[];
  // Random and sequence containers (not music)
  eMode?: Enum;
  pItems?: { AkPlaylistItem?: OneOrMany<{ ulPlayID: Id; weight: Decimal }> } & ClipAutomations;
  // Music objects
  AkMeterInfo?: MeterInfo;
  pStingers?: { CAkStinger: OneOrMany<Stinger> };
  // Music segments
  fDuration?: Decimal;
  pArrayMarkers?: { AkMusicMarkerWwise: OneOrMany<Marker> };
  // Music switch and random/sequence containers
  pRules?: { AkMusicTransitionRule: OneOrMany<TransitionRule> };
  // Music switch containers
  bIsContinuePlayback?: Decimal;
  pArguments?: { AkGameSync: OneOrMany<{ ulGroup: Id; eGroupType: Enum }> };
  AkDecisionTree?: { pNodes: DecisionTree };
  // Music random/sequence containers: the root item, then every nested
  // level after it (bank-music.js flattenPlaylist).
  pPlayList?: OneOrMany<{ AkMusicRanSeqPlaylistItem: OneOrMany<PlaylistItem> }>;
  // Music tracks
  pPlaylist?: { AkTrackSrcInfo: OneOrMany<Clip> };
  eTrackType?: Enum<"Normal" | "Random" | "Sequence" | "Switch" | "?">;
  iLookAheadTime?: Decimal;
  SwitchParams?: TrackSwitchParams;
  TransParams?: { srcFadeParams: Fade; eSyncType: Enum; uCueFilterHash: Decimal; destFadeParams: Fade };
}

export interface ClipAutomations {
  AkClipAutomation?: OneOrMany<ClipAutomation>;
}

export interface ClipAutomation {
  uClipIndex: Decimal;
  eAutoType: Enum<"Volume" | "LPF" | "HPF" | "FadeIn" | "FadeOut" | "?">;
  uNumPoints: Decimal;
  pArrayGraphPoints?: { AkRTPCGraphPoint: OneOrMany<GraphPoint> };
}

export interface AttenuationObject extends ObjectBase {
  type: "CAkAttenuation";
  pRTPCMgr?: OneOrMany<RtpcManager>;
}

/** An effect plug-in (FxCustom) or share set. */
export interface EffectObject extends ObjectBase {
  type: "CAkFxCustom" | "CAkFxShareSet";
  fxID: Enum;
  /** Source plug-ins (Sine, Silence) only. */
  fDuration?: Decimal;
  pRTPCMgr?: OneOrMany<RtpcManager>;
  pStateChunks?: { AkStateGroupChunk: OneOrMany<StateGroupChunk> };
  propertyValues?: { PluginPropertyValue: OneOrMany<{ propertyId: Decimal; rtpcAccum: Enum; fValue: Decimal }> };
  AkParameterEQFXParams?: { Band?: { EQModuleParams: OneOrMany<EqBand> }; fOutputLevel: Decimal; bProcessLFE: Decimal };
  AkGainFXParams?: { fFullbandGain: Decimal; fLFEGain: Decimal };
  /** The Flanger's fields, under dotted wwiser names ("RTPC.fWetDryMix"). */
  AkFlangerFXParams?: Record<string, Decimal | Enum>;
}

export interface EqBand {
  eFilterType: Enum;
  fGain: Decimal;
  fFrequency: Decimal;
  fQFactor: Decimal;
  bOnOff: Decimal;
}

// ── Shared blocks ────────────────────────────────────────────────────────

/** pProps: a bundle of an object's own values and one of its Randomizer
 * ranges, each present only when it has entries. */
export type PropBundles = OneOrMany<{ AkPropBundle: OneOrMany<PropEntry> }>;

export interface PropEntry {
  pID: Enum;
  /** A setting. Ids for the properties that name objects (ID_PROPS). */
  pValue?: Decimal;
  /** A Randomizer's range, in place of pValue. */
  min?: Decimal;
  max?: Decimal;
}

export interface GraphPoint {
  From: Decimal;
  To: Decimal;
  Interp: Enum;
}

/** A pRTPCMgr entry: the curves, or a block of graph points that a curve,
 * a layer or an attenuation carries. */
export interface RtpcManager {
  RTPC?: OneOrMany<RtpcCurve>;
  AkRTPCGraphPoint?: OneOrMany<GraphPoint>;
}

export interface RtpcCurve {
  RTPCID: Id;
  rtpcType: Enum;
  rtpcAccum: Enum;
  /** An AkPropID, or on an effect the plug-in's own parameter index
   * (labelled "PluginParameter"). */
  ParamID: Enum;
  rtpcCurveID: Id;
  eScaling: Enum;
  ulSize: Decimal;
  pRTPCMgr?: { AkRTPCGraphPoint: OneOrMany<GraphPoint> };
}

export interface StateGroupChunk {
  ulStateGroupID: Id;
  eStateSyncType: Enum;
  ulNumStates: Decimal;
  pStates?: { AkState: OneOrMany<StateEntry> };
}

export interface StateEntry {
  ulStateID: Id;
  "AkPropBundle<float,unsigned short>": { cProps: Decimal; pProps?: PropBundles };
}

export interface FxParams {
  bIsOverrideParentFX: Decimal;
  uNumFx: Decimal;
  bBypassAll?: Decimal;
  pFXChunk?: { FXChunk: OneOrMany<FxSlot> };
}

export interface FxSlot {
  uFXIndex: Decimal;
  fxID: Id;
  bBypass: "0" | "1";
  bShareSet: "0" | "1";
  bRendered: "0" | "1";
}

export interface MeterInfo {
  fGridPeriod: Decimal;
  fGridOffset: Decimal;
  fTempo: Decimal;
  uTimeSigNumBeatsBar: Decimal;
  uTimeSigBeatValue: Decimal;
  bMeterInfoFlag: Decimal;
}

export interface Stinger {
  TriggerID: Id;
  SegmentID: Id;
  SyncPlayAt: Enum;
  uCueFilterHash: Decimal;
  DontRepeatTime: Decimal;
  numSegmentLookAhead: Decimal;
}

export interface Fade {
  transitionTime: Decimal;
  eFadeCurve: Enum;
  iFadeOffset: Decimal;
}

export interface TransitionRule {
  uNumSrc: Decimal;
  srcID?: OneOrMany<Id>;
  uNumDst: Decimal;
  dstID?: OneOrMany<Id>;
  AkMusicTransSrcRule: Fade & {
    eSyncType: Enum;
    uCueFilterHash: Decimal;
    bPlayPostExit: Decimal;
  };
  AkMusicTransDstRule: Fade & {
    uCueFilterHash: Decimal;
    uJumpToID: Id;
    eJumpToType: Enum;
    eEntryType: Enum;
    bPlayPreEntry: Decimal;
    bDestMatchSourceCueName: Decimal;
  };
  AllocTransObjectFlag: Decimal;
  AkMusicTransitionObject?: {
    segmentID: Id;
    fadeInParams: Fade;
    fadeOutParams: Fade;
    bPlayPreEntry: Decimal;
    bPlayPostExit: Decimal;
  };
}

export interface PlaylistItem {
  SegmentID: Id;
  playlistItemID: Id;
  NumChildren: Decimal;
  eRSType: Enum;
  Loop: Decimal;
  LoopMin: Decimal;
  LoopMax: Decimal;
  Weight: Decimal;
  wAvoidRepeatCount: Decimal;
  bIsUsingWeight: Decimal;
  bIsShuffle: Decimal;
  pPlayList?: { AkMusicRanSeqPlaylistItem: OneOrMany<PlaylistItem> };
}

/** A switch container's decision tree level. */
export interface DecisionTree {
  Node: OneOrMany<DecisionNode>;
}

export interface DecisionNode {
  /** The switch or state this branch matches; "0" matches any. */
  key: Id;
  /** A leaf: the object it plays. */
  audioNodeId?: Id;
  "children.uIdx"?: Decimal;
  "children.uCount"?: Decimal;
  uWeight: Decimal;
  uProbability: Decimal;
  pNodes?: DecisionTree;
}

export interface TrackSwitchParams {
  eGroupType: Enum;
  uGroupID: Id;
  uDefaultSwitch: Id;
  numSwitchAssoc: Decimal;
  /** The switch each sub-track plays for, by sub-track index. */
  arSwitchAssoc: Id[];
}
