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
