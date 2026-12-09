import type { Catalog, GameSyncSettings } from "./catalog.d.ts";
import type { Draft, PlayableSegment, Takes } from "./player.d.ts";
import type { GameSync } from "../src/audio/wwise.ts";
import type { LibraryCue, ChoiceId } from "../src/catalog/library.ts";
import type { createLibraryPlayback } from "../public/library-playback.ts";
import type { createLibrarySelection } from "../public/library-selection.ts";
import type { versionsPaneState } from "../src/state/versions-pane-state.ts";

export interface PlayerCatalog {
  cues: LibraryCue[];
  events: Catalog["events"];
  nodes: Catalog["objects"];
  media: Catalog["media"];
  segments: Map<ChoiceId, PlayableSegment>;
  baseline: GameSync;
  settings: GameSyncSettings;
  audioAvailable: boolean;
}
export type ResolveChoice = (id: ChoiceId) => PlayableSegment | null;
export type ImpliedFor = (id: ChoiceId, from: GameSync) => GameSync | null;
export type TakesFor = (base: PlayableSegment | null, draft: Draft) => Takes;
export interface PlaybackState {
  selected?: LibraryCue;
  segment: PlayableSegment | null | undefined;
  metadata: Promise<boolean> | null;
  variants: Takes;
}
export type Playback = ReturnType<typeof createLibraryPlayback>;
export type Selection = ReturnType<typeof createLibrarySelection>;
export type Panes = ReturnType<typeof versionsPaneState>;
