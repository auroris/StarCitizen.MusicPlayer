import { identityKey, readSnapshot } from "../public/index-snapshot.js";
import { versionManagerState } from "../public/version-manager-state.js";
import { versionDialog } from "../public/version-dialog.js";
import { prefs } from "../public/prefs.js";

export function browserVersions(db, { openVersion, addInstall }) {
  let published = [];
  async function versions() {
    const rows = new Map(published.map(row => [row.id, row]));
    for (const row of await db.versions()) rows.set(row.id, row);
    return [...rows.values()];
  }

  // Only the File selected in this tab grants access to audio.
  const vm = versionManagerState({ db: { ...db, versions, installs: async () => [] }, prefs: prefs() });
  const dialog = versionDialog({
    db, vm, openVersion, addInstall,
    async refreshVersions() {
      vm.state.versions = await versions();
      const response = await fetch("/snapshot-list.json");
      if (!response.ok) throw Error("Could not load the published snapshot list.");
      published = await response.json();
      return versions();
    },
    async prepareSelection(id, baseline) {
      for (const key of [id, baseline]) {
        const row = vm.state.versions.find(item => item.id === key);
        if (!row?.url) continue;
        if (!await db.get(key)) {
          document.querySelector("#version-status").textContent = "Loading " + row.label + "…";
          const response = await fetch(row.url);
          if (!response.ok) throw Error("Could not download " + row.label);
          const data = await readSnapshot(await response.blob());
          if (identityKey(data.archive) !== key) throw Error("Snapshot does not match " + row.label);
          await db.save(data);
        }
        vm.state.versions = await versions();
      }
    },
  });
  for (const selector of ["#add-install", "#empty-add-install"]) {
    const button = document.querySelector(selector);
    button.textContent = "Open Data.p4k…";
    button.title = "Choose a Star Citizen archive";
  }
  document.querySelector(".vm-empty-copy").textContent = "Open Data.p4k to play music, or import an index to browse a game build.";
  return {
    async activate(id, available) {
      vm.state.active = { id, folder: available ? "Data.p4k" : "" };
      vm.state.versions = await versions();
      dialog.setAudioAvailable(available);
    },
    setupComparison: dialog.setupComparison,
  };
}
