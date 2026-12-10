// The catalog store: the music the Library and Music Logic read, and how far
// loading it has got. `data` is the catalog object the other stores and the
// views read at call time (cues, events, media, nodes, segments, settings,
// baseline, audioAvailable); `cues`, `gameVersion` and `audioAvailable` are
// signals for what is shown of it, and `status` says whether it is loading,
// waiting for an archive to be picked (`needs-archive`), ready (with music
// or `empty`) or failed (`error`, with its message). `indexing` is the index
// being made (its heading and stage) and `indexStep` the last progress the
// indexer reported, for the index card (ui/shell/CatalogGate).
import { batch, computed, signal } from "@preact/signals-core";
import type { IndexProgress } from "../../types/hosts.d.ts";
import type { PlayerCatalog } from "../../types/library-ui.d.ts";
import type { LibraryCue } from "../catalog/library.ts";
import { regionOptions } from "../catalog/library-filter.ts";

export type CatalogStatus = "loading" | "needs-archive" | "ready" | "empty" | "error";

export function createCatalog() {
  const data: PlayerCatalog = {
    cues: [], events: [], media: {}, nodes: {}, segments: new Map(),
    settings: { names: {}, parameters: {}, switchGroups: {}, stateGroups: {} },
    baseline: { groups: {}, parameters: {} },
    audioAvailable: true,
  };
  const status = signal<CatalogStatus>("loading"),
    error = signal(""),
    cues = signal<LibraryCue[]>([]),
    gameVersion = signal(""),
    audioAvailable = signal(true),
    indexing = signal<{ heading: string; stage: string; run: object } | null>(null),
    indexStep = signal<IndexProgress | null>(null);
  return {
    data, status, error, cues, gameVersion, audioAvailable, indexing, indexStep,
    // An archive must be picked before there is music.
    needArchive() {
      status.value = "needs-archive";
    },
    // An archive is picked: the music is on its way.
    picked() {
      if (status.value === "needs-archive") status.value = "loading";
    },
    // An index being made: begin(heading, stage), each reported step (with
    // the stage it is, when said), and its end.
    index: {
      begin(heading: string, stage: string) {
        batch(() => {
          indexStep.value = null;
          indexing.value = { heading, stage, run: {} };
        });
      },
      stage(stage: string) {
        if (indexing.peek()) indexing.value = { ...indexing.peek()!, stage };
      },
      step(progress: IndexProgress, stage?: string) {
        batch(() => {
          indexStep.value = progress;
          if (stage) indexing.value = indexing.peek() && { ...indexing.peek()!, stage };
        });
      },
      end() {
        indexing.value = null;
      },
    },
    // The location list's options for the cues there are.
    regionOptions: computed(() => regionOptions(cues.value)),
    // The music is in: `data` holds it.
    loaded({ version }: { version: string }) {
      batch(() => {
        gameVersion.value = version;
        audioAvailable.value = data.audioAvailable;
        cues.value = data.cues;
        status.value = data.cues.length ? "ready" : "empty";
      });
    },
    failed(message: string) {
      error.value = message;
      if (status.value === "loading") status.value = "error";
    },
  };
}
export type CatalogStore = ReturnType<typeof createCatalog>;
