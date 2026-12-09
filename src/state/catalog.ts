// The catalog store: the music the Library and Music Logic read, and how far
// loading it has got. `data` is the catalog object the other stores and the
// views read at call time (cues, events, media, nodes, segments, settings,
// baseline, audioAvailable); `cues`, `gameVersion` and `audioAvailable` are
// signals for what is shown of it, and `status` says whether it is loading,
// ready (with music or `empty`) or failed (`error`, with its message).
import { computed, signal } from "@preact/signals-core";
import type { PlayerCatalog } from "../../types/library-ui.d.ts";
import type { LibraryCue } from "../catalog/library.ts";
import { regionOptions } from "../catalog/library-filter.ts";

export type CatalogStatus = "loading" | "ready" | "empty" | "error";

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
    audioAvailable = signal(true);
  return {
    data, status, error, cues, gameVersion, audioAvailable,
    // The location list's options for the cues there are.
    regionOptions: computed(() => regionOptions(cues.value)),
    // The music is in: `data` holds it.
    loaded({ version }: { version: string }) {
      gameVersion.value = version;
      audioAvailable.value = data.audioAvailable;
      cues.value = data.cues;
      status.value = data.cues.length ? "ready" : "empty";
    },
    failed(message: string) {
      error.value = message;
      if (status.value === "loading") status.value = "error";
    },
  };
}
export type CatalogStore = ReturnType<typeof createCatalog>;
