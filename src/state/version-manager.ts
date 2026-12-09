import { signal } from "@preact/signals-core";
import { identityOf, sameArchive } from "../catalog/index-snapshot.ts";
import { newestFirst } from "../catalog/version-list.ts";

import type { VersionStore, VersionInfo, ActiveVersion, InstallRow } from "../catalog/version-store.ts";
import type { Snapshot } from "../../types/catalog.d.ts";
import type { prefs as preferences } from "./prefs.ts";
type Preferences = ReturnType<typeof preferences>;
export const activeKey = "sc-music-active-version";
export const comparisonKey = (id: string) => "sc-music-compare-" + id;

// The remembered version as { id?, folder? }; anything else reads as {}.
export function storedActive(prefs: Preferences): ActiveVersion {
  const parsed = prefs.getJSON(activeKey, {});
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
}

// The version manager's store. `db` is the version store, `prefs` a prefs()
// store. `state` is plain; each method that changes it, and refresh() after
// a host writes it, tells the dialog through `news`. `isOpen` and `busy`
// (while a file or an installation is being read) are the dialog's.
export function versionManagerState({ db, prefs, active = {}, versions = [], installs = [] }: { db: VersionStore; prefs: Preferences; active?: ActiveVersion; versions?: VersionInfo[]; installs?: InstallRow[] }) {
  const state = {
    active,
    versions,
    installs,
    selectedId: "",
    compareId: "",
    appliedCompareId: "",
    statusMessage: "",
    statusTone: "",
    // The version whose removal waits for a second click.
    removeArmed: "",
    // Whether the version open plays audio, and whether a Library is open to
    // apply a comparison to: the host's to say.
    audioAvailable: false,
    hasLibrary: false,
  };
  const news = signal(0), isOpen = signal(false), busy = signal(false);
  const changed = <T>(value: T) => (news.value++, value);

  const defaultBase = (id?: string) => {
    if (!id) return "";
    const stored = prefs.get(comparisonKey(id));
    if (stored !== null) return stored;
    return state.installs.find((item) => item.id === id && item.previous)?.previous ?? "";
  };

  // The stored (or install's previous) baseline for `id`, if still saved.
  function resolvedCompareFor(id?: string) {
    const base = defaultBase(id);
    return state.versions.some((item) => item.id === base && item.id !== id) ? base : "";
  }

  // Anything said since gives up a removal waiting for its second click.
  function setStatus(message: string, tone = "") {
    state.removeArmed = "";
    state.statusMessage = message;
    state.statusTone = tone;
  }

  function choose(id: string) {
    state.selectedId = id;
    state.compareId = resolvedCompareFor(id);
  }

  // The open version if saved, else the newest.
  function selectDefault() {
    const sorted = newestFirst(state.versions);
    choose(state.versions.some((item) => item.id === state.active.id)
      ? state.active.id!
      : (sorted[0]?.id ?? ""));
  }

  return {
    state, news, isOpen, busy,
    resolvedCompareFor,
    setStatus: (message: string, tone = "") => changed(setStatus(message, tone)),
    refresh: () => changed(undefined),
    open() {
      selectDefault();
      setStatus("");
      changed(isOpen.value = true);
    },
    close() {
      isOpen.value = false;
    },
    // False when nothing changed.
    select(id: string) {
      if (state.selectedId === id) return false;
      choose(id);
      setStatus("");
      return changed(true);
    },
    activate(id: string) {
      if (state.selectedId !== id) changed(choose(id));
    },
    toggleCompare(id: string) {
      if (id === state.selectedId) return false;
      state.compareId = state.compareId === id ? "" : id;
      setStatus("");
      return changed(true);
    },
    clearCompare() {
      state.compareId = "";
      changed(setStatus(""));
    },
    // Removal takes two clicks: the first arms it and says what is lost, the
    // second (true) goes ahead. An index built from an install can be built
    // again; an imported one only from its file.
    armRemove(id: string, label: string) {
      if (state.removeArmed === id) {
        state.removeArmed = "";
        return changed(true);
      }
      const rebuildable = state.installs.some((item) => item.id === id);
      setStatus("Click again to remove " + label + ". " + (rebuildable
        ? "Adding its installation again indexes it anew."
        : "It cannot be recovered without an exported copy."), "warn");
      state.removeArmed = id;
      return changed(false);
    },
    // Deletes a version; a baseline choice naming it becomes "none" (removing
    // the key would fall back to the install's previous). True when the
    // applied comparison was that version and must be applied again.
    async remove(id: string) {
      await db.remove(id);
      prefs.remove(comparisonKey(id));
      for (const item of state.versions) {
        if (prefs.get(comparisonKey(item.id)) === id) {
          prefs.set(comparisonKey(item.id), "");
        }
      }
      state.versions = await db.versions();
      state.installs = await db.installs();
      if (state.compareId === id) state.compareId = "";
      if (state.selectedId === id) selectDefault();
      return changed(state.appliedCompareId === id);
    },
    // A snapshot built from an install here stays; startup would re-index over
    // an imported one. It is the install's when it is of the same archive and
    // layout, whatever build id either was filed under: the web player, which
    // cannot read an install's build, files the same archive without one.
    async importSnapshot(data: Snapshot) {
      const mine = state.installs.find((item) => {
        const known = item.id && identityOf(item.id);
        return known && known.layout === data.archive.layout && sameArchive(known, data.archive);
      });
      const local = mine && state.versions.find((item) => item.id === mine.id);
      const info = local || (await db.save(data));
      state.versions = await db.versions();
      choose(info.id);
      setStatus((local ? "Already indexed " : "Imported ") + info.label, "info");
      return changed(info);
    },
    // Saves the baseline choice and says what the primary button does next:
    // "none", "reopen" (another version or no library yet), "apply" or "close".
    commit(hasLibrary: boolean) {
      if (!state.selectedId) return "none";
      prefs.set(comparisonKey(state.selectedId), state.compareId);
      if (state.selectedId !== state.active.id || !hasLibrary) return "reopen";
      return state.compareId !== state.appliedCompareId ? "apply" : "close";
    },
    // The open version's baseline: its summary and saved snapshot, if any.
    async loadComparison() {
      const id = resolvedCompareFor(state.active.id);
      const info = state.versions.find((item) => item.id === id && id !== state.active.id);
      const older = info ? await db.get(id) : null;
      state.appliedCompareId = older ? id : "";
      return changed({ info, older });
    },
    rememberActive(selection = state.active) {
      prefs.setJSON(activeKey, selection);
    },
  };
}

// What the dialog's parts ask of their owner (state/version-dialog.ts),
// the words a host may change, and what the app draws the dialog with once
// the host has it (shell.versionManager).
export interface ManagerActions {
  select(id: string): void;
  activate(id: string): void;
  toggleCompare(id: string): void;
  exportVersion(id: string, label: string): void;
  remove(id: string, label: string): void;
  clearCompare(): void;
  commit(): void;
  addInstall(): void;
  importFile(file: File): void;
}
export interface ManagerWording {
  addInstall: string;
  addInstallTitle: string;
  emptyAddInstall: string;
  emptyCopy: string;
}
export interface VersionManagerProps {
  vm: ReturnType<typeof versionManagerState>;
  actions: ManagerActions;
  wording: ManagerWording;
}
// What the desktop app's add buttons and empty library say.
export const DESKTOP_WORDING: ManagerWording = {
  addInstall: "+ Add install…",
  addInstallTitle: "Choose a Star Citizen folder containing Data.p4k",
  emptyAddInstall: "+ Add game installation…",
  emptyCopy: "Choose a Star Citizen installation folder to play audio and use Music Logic, or import a shared index to browse tracks and compare builds.",
};
