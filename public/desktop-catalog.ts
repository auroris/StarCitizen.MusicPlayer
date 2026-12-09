import { snapshot } from "./index-snapshot.js";
import { versionStore } from "./version-store.js";
import { versionDialog } from "./version-dialog.js";
import { storedActive, versionManagerState } from "./version-manager-state.js";
import { resolveStartup } from "./desktop-startup.js";
import { indexProgress } from "./index-progress.js";
import { prefs } from "./prefs.js";
import { $, status } from "./ui.js";

async function indexInstall(api, source) {
  const steps = {
    dump: "Reading soundbanks",
    scan: "Finding music references",
    catalog: "Linking cues and layers",
    desktop_media: "Indexing recordings",
  };
  const card = $("#index-card");
  const stageLabel = $("#index-stage");
  const progress = indexProgress($("#index-progress"));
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

export async function desktopCatalog() {
  const api = window.desktopMusic;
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
  const manage = $("#manage-versions");
  let source;
  function reopen(selection) {
    vm.rememberActive(selection);
    location.reload();
  }
  const dialog = versionDialog({
    db, vm,
    openVersion: id => reopen({ id }),
    async addInstall() {
      const picked = await api.install(true);
      if (picked) reopen({ folder: picked.folder });
    },
  });
  manage.disabled = true;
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
    if (result.missing) {
      dialog.openManager();
      throw Error("Add an installation or import a music index to open the Library.");
    }
    state.active = result.active;
    state.versions = result.versions;
    state.installs = result.installs;
    vm.rememberActive();
    if (result.unsaved) status("Index could not be saved for the next launch.");
    dialog.setAudioAvailable(Boolean(source));
    return {
      ...current.catalog, channel: current.channel, audioAvailable: Boolean(source),
      setupComparison: dialog.setupComparison,
    };
  } finally {
    manage.disabled = false;
  }
}
