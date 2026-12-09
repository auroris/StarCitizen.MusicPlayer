import { publishedList, publishedSnapshot } from "./published.js";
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
      published = await publishedList();
      return versions();
    },
    async prepareSelection(id, baseline) {
      for (const key of [id, baseline]) {
        const row = vm.state.versions.find(item => item.id === key);
        if (!row?.url) continue;
        if (!await db.get(key)) {
          document.querySelector("#version-status").textContent = "Loading " + row.label + "…";
          await db.save(await publishedSnapshot(row));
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
