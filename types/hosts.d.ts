import type { Catalog, Snapshot } from "./catalog.d.ts";

export interface InstallSource {
  key: string;
  channel: string;
  folder: string;
  build: string | null;
}
export interface IndexProgress { step: string; done?: number; total?: number }
export interface DesktopMusic {
  install(choice: boolean | string): Promise<InstallSource | null>;
  index(key: string): Promise<Catalog>;
  mount(key: string | null, entries?: Catalog["entries"]): Promise<boolean>;
  progress(listener: (progress: IndexProgress) => void): () => void;
}
// `label` names the index compared with.
export type Compare = (older: Snapshot | null, label?: string) => void;
export type PlayerCatalog = Catalog & {
  channel: string;
  audioAvailable: boolean;
  setupComparison?: (callback: Compare) => Promise<void>;
};
declare global {
  interface Window {
    desktopMusic?: DesktopMusic;
    browserMusic?: PlayerCatalog;
  }
}

/** The catalog as a host hands it to the app (app-catalog.ts loadCatalog()). */
export interface LoadedCatalog {
  events: Catalog["events"]; media: Catalog["media"]; nodes: Catalog["objects"]; segmentList: Catalog["segments"];
  gameSync?: Catalog["gameSync"]; channel?: string | null; build?: string | null;
  setupComparison?: PlayerCatalog["setupComparison"]; audioAvailable: boolean;
}
/** A page link's route: its slug, the cue and the versions it opens. */
export type SongRoute = [string, import("../src/catalog/library.ts").ChoiceId, import("../src/catalog/library.ts").ChoiceId[]];

/**
 * What the page it runs in lets the app do (docs/preact-refactor-plan.md
 * 6.5), made by the entry and kept as state.host. Each member is named for
 * what it permits; a missing one means the host cannot. Nothing outside the
 * entries and src/hosts asks which host it is on.
 */
export interface Host {
  /** For messages only: never branch on it. */
  kind: "web" | "desktop" | "server";
  /** The catalog, once there is one; the host tells the state how it goes. */
  loadCatalog(state: import("../src/state/app-state.ts").AppState): Promise<LoadedCatalog>;
  /** Reads pieces of recordings, `atOnce` at a time. */
  pieceReader?: { read: import("../src/audio/recording-source.ts").PieceReader; atOnce: number };
  /** Versions can be managed (added, imported, compared): the Manage versions dialog. */
  versions?: { manage: true };
  /** An archive has to be picked before there is music (the web player). */
  pickArchive?: ArchivePicker;
  /** The page links (/song/…) the player follows; absent where the page has no links. */
  songRoutes?(): Promise<SongRoute[]>;
  /** The encoder's WebAssembly is served gzip-compressed. */
  compressedEncoder?: boolean;
}

/** The web player's archive picking (src/hosts/web.ts), which CatalogGate shows. */
export interface ArchivePicker {
  /** Asks for an archive and opens it; `choose()` opens the page's own file chooser where the browser has no other. */
  pick(choose: () => void): void;
  /** Opens an archive chosen with the page's file chooser. */
  open(file: File): void;
  /** Where the page's file chooser is: Manage versions' "Open Data.p4k…" opens it too. */
  setChooser(choose: (() => void) | null): void;
  /** The archive from last time that one click reopens, by name; null when none. */
  reopenName: import("@preact/signals-core").ReadonlySignal<string | null>;
  reopen(): void;
  /** Picking waits while an archive opens. */
  busy: import("@preact/signals-core").ReadonlySignal<boolean>;
}
