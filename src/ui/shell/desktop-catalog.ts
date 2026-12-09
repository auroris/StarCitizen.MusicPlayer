import { snapshot } from "../../catalog/index-snapshot.ts";
import { versionStore } from "../../catalog/version-store.ts";
import { versionDialog } from "../versions/version-dialog.ts";
import { storedActive, versionManagerState } from "../../state/version-manager.ts";
import { resolveStartup } from "./desktop-startup.ts";
import { indexProgress } from "../../catalog/index-progress.ts";
import { prefs } from "../../state/prefs.ts";
import { $, status } from "../primitives/ui.ts";

import type { DesktopMusic, InstallSource } from "../../../types/hosts.d.ts";
import type { Shell } from "../../state/shell.ts";
import type { ActiveVersion } from "../../catalog/version-store.ts";
async function indexInstall(api: DesktopMusic, source: InstallSource) {
  const steps: Record<string, string> = {
    dump: "Reading soundbanks",
    scan: "Finding music references",
    catalog: "Linking cues and layers",
    desktop_media: "Indexing recordings",
  };
  const card = $("#index-card");
  const stageLabel = $("#index-stage");
  const progress = indexProgress($<HTMLProgressElement>("#index-progress"));
  const offProgress = api.progress(({ step, done, total }) => {
    if (!Object.hasOwn(steps, step)) return;
    progress.advance(step, done, total);
    stageLabel.textContent = steps[step];
  });
  try {
    $("#index-heading").textContent = "Indexing " + source.channel + " music library";
    stageLabel.textContent = "Preparing index…";
    card.hidden = false;
    progress.start();
    return snapshot(source, await api.index(source.key));
  } finally {
    offProgress();
    progress.stop();
    card.hidden = true;
  }
}

// `shell`: the header's store, told while startup runs and given Manage
// versions.
export async function desktopCatalog(shell: Pick<Shell, "busy" | "openVersions">) {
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
      index: (chosen) => indexInstall(api, chosen),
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
    if (result.unsaved) status("Index could not be saved for the next launch.");
    dialog.setAudioAvailable(Boolean(source));
    return {
      ...current.catalog, channel: current.channel, audioAvailable: Boolean(source),
      setupComparison: dialog.setupComparison,
    };
  } finally {
    shell.busy.value = false;
  }
}
