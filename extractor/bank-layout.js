// The bank version 154 layout the HIRC and STMG parsers step over without
// reading, as byte sizes. Field names follow the Wwise SDK structures as
// wwiser documents them; a size the parsers rely on whose fields are not
// identified here says so. test/helpers/bank-builder.js writes the same
// layout from these sizes.
export const BANK_VERSION = 154;

// NodeBaseParams, in the order bank-blocks.js base() reads it.
export const BASE = {
  // bIsOverrideParentFX u8, before the effect count.
  fxOverride: 1,
  // bitsFXBypass u8, present only when there are effects.
  fxBypass: 1,
  // One effect slot: uFXIndex u8, fxID u32, a flags u8 (share set, rendered).
  fxSlot: 6,
  // bIsOverrideParentMetadata u8, before the metadata count.
  metadataOverride: 1,
  // One metadata slot: uFXIndex u8, fxID u32, bIsShareSet u8.
  metadataSlot: 6,
  // OverrideBusId u32, before DirectParentID.
  overrideBus: 4,
  // The priority and MIDI override bits u8, after DirectParentID.
  priorityBits: 1,
  // uBits3d u8, when uBitsPositioning overrides the parent's and has 3D.
  bits3d: 1,
  // ePathMode u8 and TransitionTime s32, when the 3D position follows a path.
  pathMode: 5,
  // One path vertex: x, y, z f32 and Duration s32.
  pathVertex: 16,
  // One path playlist item, AkPathListItemOffset (ulVerticesOffset u32,
  // iNumVertices u32), with its Ak3DAutomationParams (x, y, z ranges f32).
  pathItem: 20,
  // The four user auxiliary bus ids u32, when the aux bits have bHasAux.
  auxBuses: 16,
  // reflectionsAuxBus u32, then the advanced settings bits u8 (kill newest,
  // use virtual behaviour, ...), before eVirtualQueueBehavior.
  beforeVirtualQueue: 5,
  // u16MaxNumInstance u16, eBelowThresholdBehavior u8, then the HDR bits u8.
  afterVirtualQueue: 4,
  // A state property after its id (vari): accumType u8 and inDb u8.
  stateProperty: 2,
};
// The aux bits flag that the four user auxiliary bus ids follow.
export const HAS_AUX = 8;

// AkBankSourceData: what follows the source id, the rest of its
// AkMediaInformation: cacheID u32 (the one each of the track's clips names
// again), uInMemoryMediaSize u32, uSourceBits u8 (language specific, prefetch,
// non-cachable, has source). As wwiser lists them, and as Star Citizen's
// music tracks hold them.
export const SOURCE_TAIL = 9;

// CAkRanSeqCntr, between NodeBaseParams and eMode: sLoopCount, sLoopModMin,
// sLoopModMax u16, fTransitionTime, fTransitionTimeModMin,
// fTransitionTimeModMax f32, wAvoidRepeatCount u16, eTransitionMode u8,
// eRandomMode u8.
export const RANSEQ_BEFORE_MODE = 22;
// The playlist flags u8 after eMode (weighting, continuous play and the like).
export const RANSEQ_BITS = 1;

// CAkSwitchCntr, between NodeBaseParams and the children: eGroupType u8,
// ulGroupID u32, ulDefaultSwitch u32, bIsContinuousValidation u8.
export const SWITCH_BEFORE_CHILDREN = 10;

// STMG: the project-wide voice settings before the state groups:
// uFilterBehavior u16, fVolumeThreshold f32 (dB), maxNumVoicesLimitInternal
// u16, maxNumDangerousVirtVoicesLimitInternal u16. As wwiser lists them;
// Star Citizen's Init.bnk reads 0, -60, 256 and 50 there.
export const SETTINGS_HEADER = 10;
