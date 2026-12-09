import { publishedList, publishedSnapshot } from "./published.ts";
import { versionManagerState } from "../src/ui/versions/version-manager-state.ts";
import { versionDialog } from "../src/ui/versions/version-dialog.ts";
import { prefs } from "../src/state/prefs.ts";

import type { VersionInfo, VersionStore } from "../src/catalog/version-store.ts";
import type { PublishedVersion } from "./published.ts";
import { $ } from "../src/ui/primitives/ui.ts";
import type { Shell } from "../src/state/shell.ts";

export function browserVersions(db: VersionStore, { shell, openVersion, addInstall }: { shell: Pick<Shell, "openVersions">; openVersion(id: string): unknown; addInstall(): void }) {
  let published: PublishedVersion[] = [];
  async function versions() {
    const rows = new Map<string, VersionInfo>(published.map(row => [row.id, row]));
    for (const row of await db.versions()) rows.set(row.id, row);
    return [...rows.values()];
  }

  // Only the File selected in this tab grants access to audio.
  const vm = versionManagerState({ db: { ...db, versions, installs: async () => [] }, prefs: prefs() });
  const dialog = versionDialog({
    db, vm, shell, openVersion, addInstall,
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
          $("#version-status").textContent = "Loading " + row.label + "…";
          await db.save(await publishedSnapshot({ ...row, url: row.url }));
        }
        vm.state.versions = await versions();
      }
    },
  });
  for (const selector of ["#add-install", "#empty-add-install"]) {
    const button = $(selector);
    button.textContent = "Open Data.p4k…";
    button.title = "Choose a Star Citizen archive";
  }
  $(".vm-empty-copy").textContent = "Open Data.p4k to play music, or import an index to browse a game build.";
  return {
    async activate(id: string, available: boolean) {
      vm.state.active = { id, folder: available ? "Data.p4k" : "" };
      vm.state.versions = await versions();
      dialog.setAudioAvailable(available);
    },
    setupComparison: dialog.setupComparison,
  };
}
