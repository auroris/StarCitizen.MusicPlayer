import type { DesktopMusic, InstallSource } from "../../../types/hosts.d.ts";
import type { Snapshot } from "../../../types/catalog.d.ts";
import type { ActiveVersion, InstallRow, VersionInfo, VersionStore, SavedIndex } from "../../catalog/version-store.ts";
import { archiveIdentity, identityKey } from "../../catalog/index-snapshot.ts";
import { newestFirst } from "../versions/version-manager-view.ts";

// What start-up opens: the remembered install (or the default one), else the
// first readable snapshot, the remembered one first, plus an install on disk
// that still holds it. `active` is replaced only when a snapshot is chosen.
interface Startup {
  api: DesktopMusic; db: VersionStore; active: ActiveVersion; versions: VersionInfo[]; installs: InstallRow[];
}
type Index = (source: InstallSource) => Promise<Snapshot>;
export async function chooseStartup({ api, db, active, versions, installs }: Startup) {
  let source, current;
  await api.mount(null);
  if (active.folder || !active.id)
    source = await api.install(active.folder || false).catch(() => null);
  if (!source) {
    const preferred = active.id ?? installs.find(item => item.folder === active.folder)?.id;
    const candidates = newestFirst(versions);
    const first = candidates.find(item => item.id === preferred);
    const ordered = first ? [first, ...candidates.filter(item => item !== first)] : candidates;
    for (const candidate of ordered) {
      current = await db.get(candidate.id);
      if (!current) continue;
      active = { id: candidate.id };
      for (const install of installs.filter(item => item.id === candidate.id)) {
        const found = await api.install(install.folder).catch(() => null);
        const identity = found && archiveIdentity(found.key);
        // A newer index layout still belongs to the same archive. Re-index
        // that install while retaining the old snapshot for comparisons.
        if (identity && identityKey({ ...identity, layout: current.archive.layout }) === candidate.id) {
          source = found;
          break;
        }
      }
      break;
    }
  }
  return { active, source, current };
}

// Mounts an install from its saved local snapshot, or indexes it afresh with
// `index(source)` when that is missing or no longer mounts, and records it.
export async function openInstall({ api, db, source, versions, installs, index }: Omit<Startup, "active"> & { source: InstallSource; index: Index }) {
  const id = identityKey(archiveIdentity(source.key));
  const known = installs.find(item => item.folder === source.folder);
  let current: SavedIndex | undefined = await db.get(id);
  const mounted = current?.origin === "local" && await api.mount(source.key, current.catalog.entries);
  if (!mounted || !current) {
    current = await index(source);
    if (!(await api.mount(source.key, current.catalog.entries)))
      throw Error("Could not verify the local recording index.");
  }
  // The index is mounted: a failed save (quota, a full disk, another window
  // upgrading the database) costs only the next launch, so it still opens.
  let unsaved = false;
  if (!mounted || known?.id !== id) {
    try {
      await db.save(current, { id, folder: source.folder, previous: known?.id === id ? known.previous : known?.id });
      versions = await db.versions();
      installs = await db.installs();
    } catch {
      unsaved = true;
    }
  }
  return { current, active: { id, folder: source.folder }, versions, installs, indexed: !mounted, unsaved };
}

// The whole start-up decision. `onChoose` sees the choice before the install
// is opened, so a failed index still leaves the chosen version in view.
// `missing` means there is nothing to open: no install and no saved index.
// `unsaved` means the opened index could not be saved for the next launch.
export async function resolveStartup({ api, db, active, versions, installs, index, onChoose = () => {} }: Startup & { index: Index; onChoose?(choice: Awaited<ReturnType<typeof chooseStartup>>): void }) {
  const choice = await chooseStartup({ api, db, active, versions, installs });
  onChoose(choice);
  if (choice.source) {
    const opened = await openInstall({ api, db, source: choice.source, versions, installs, index });
    return { ...choice, ...opened, missing: false };
  }
  return { ...choice, versions, installs, indexed: false, unsaved: false, missing: !choice.current };
}
