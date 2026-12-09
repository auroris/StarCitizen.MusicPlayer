import { snapshot } from "../../catalog/index-snapshot.ts";
import { versionStore } from "../../catalog/version-store.ts";
import { versionDialog } from "../versions/version-dialog.ts";
import { storedActive, versionManagerState } from "../../state/version-manager.ts";
import { resolveStartup } from "./desktop-startup.ts";
import { prefs } from "../../state/prefs.ts";

import type { DesktopMusic, InstallSource } from "../../../types/hosts.d.ts";
import type { Shell } from "../../state/shell.ts";
import type { CatalogStore } from "../../state/catalog.ts";
import type { ActiveVersion } from "../../catalog/version-store.ts";
// Indexes the install, telling the catalog store how it goes (the index card).
async function indexInstall(api: DesktopMusic, source: InstallSource, catalog: Pick<CatalogStore, "index">) {
  const steps: Record<string, string> = {
    dump: "Reading soundbanks",
    scan: "Finding music references",
    catalog: "Linking cues and layers",
    desktop_media: "Indexing recordings",
  };
  const offProgress = api.progress((progress) => {
    if (Object.hasOwn(steps, progress.step)) catalog.index.step(progress, steps[progress.step]);
  });
  try {
    catalog.index.begin("Indexing " + source.channel + " music library", "Preparing index…");
    return snapshot(source, await api.index(source.key));
  } finally {
    offProgress();
    catalog.index.end();
  }
}

// `shell`: the header's store, told while startup runs and given Manage
// versions; `catalog`: the catalog store, told how indexing goes; `say`:
// the status line.
export async function desktopCatalog(shell: Pick<Shell, "busy" | "openVersions" | "versionManager">, catalog: Pick<CatalogStore, "index">, say: (text: string) => void) {
  const api = window.desktopMusic!;
  const db = await versionStore();
  const store = prefs();
  const vm = versionManagerState({
    db,
    prefs: store,
    active: storedActive(store),
    versions: await db.versions(),
    installs: await db.installs(),
  });
  const state = vm.state;
  let source: InstallSource | null | undefined;
  function reopen(selection: ActiveVersion) {
    vm.rememberActive(selection);
    location.reload();
  }
  const dialog = versionDialog({
    db, vm, shell,
    openVersion: id => reopen({ id }),
    async addInstall() {
      const picked = await api.install(true);
      if (picked) reopen({ folder: picked.folder });
    },
  });
  shell.busy.value = true;
  try {
    const result = await resolveStartup({
      api,
      db,
      active: state.active,
      versions: state.versions,
      installs: state.installs,
      index: (chosen) => indexInstall(api, chosen, catalog),
      onChoose(choice) {
        state.active = choice.active;
        source = choice.source;
      },
    });
    const { current } = result;
    if (!current) {
      dialog.openManager();
      throw Error("Add an installation or import a music index to open the Library.");
    }
    state.active = result.active;
    state.versions = result.versions;
    state.installs = result.installs;
    vm.refresh();
    vm.rememberActive();
    if (result.unsaved) say("Index could not be saved for the next launch.");
    dialog.setAudioAvailable(Boolean(source));
    return {
      ...current.catalog, channel: current.channel, audioAvailable: Boolean(source),
      setupComparison: dialog.setupComparison,
    };
  } finally {
    shell.busy.value = false;
  }
}
