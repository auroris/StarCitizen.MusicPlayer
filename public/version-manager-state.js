import { identityOf, sameArchive } from "./index-snapshot.js";
import { newestFirst } from "./version-manager-view.js";

export const activeKey = "sc-music-active-version";
export const comparisonKey = (id) => "sc-music-compare-" + id;

// The remembered version as { id?, folder? }; anything else reads as {}.
export function storedActive(prefs) {
  const parsed = prefs.getJSON(activeKey, {});
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
}

// The version manager's state. `db` is the version store, `prefs` a prefs()
// store. Methods change `state` only; the caller renders and touches the DOM.
export function versionManagerState({ db, prefs, active = {}, versions = [], installs = [] }) {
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
  };

  const defaultBase = (id) => {
    if (!id) return "";
    const stored = prefs.get(comparisonKey(id));
    if (stored !== null) return stored;
    return state.installs.find((item) => item.id === id && item.previous)?.previous ?? "";
  };

  // The stored (or install's previous) baseline for `id`, if still saved.
  function resolvedCompareFor(id) {
    const base = defaultBase(id);
    return state.versions.some((item) => item.id === base && item.id !== id) ? base : "";
  }

  // Anything said since gives up a removal waiting for its second click.
  function setStatus(message, tone = "") {
    state.removeArmed = "";
    state.statusMessage = message;
    state.statusTone = tone;
  }

  function choose(id) {
    state.selectedId = id;
    state.compareId = resolvedCompareFor(id);
  }

  // The open version if saved, else the newest.
  function selectDefault() {
    const sorted = newestFirst(state.versions);
    choose(state.versions.some((item) => item.id === state.active.id)
      ? state.active.id
      : (sorted[0]?.id ?? ""));
  }

  return {
    state,
    resolvedCompareFor,
    setStatus,
    open() {
      selectDefault();
      setStatus("");
    },
    // False when nothing changed.
    select(id) {
      if (state.selectedId === id) return false;
      choose(id);
      setStatus("");
      return true;
    },
    activate(id) {
      if (state.selectedId !== id) choose(id);
    },
    toggleCompare(id) {
      if (id === state.selectedId) return false;
      state.compareId = state.compareId === id ? "" : id;
      setStatus("");
      return true;
    },
    clearCompare() {
      state.compareId = "";
      setStatus("");
    },
    // Removal takes two clicks: the first arms it and says what is lost, the
    // second (true) goes ahead. An index built from an install can be built
    // again; an imported one only from its file.
    armRemove(id, label) {
      if (state.removeArmed === id) {
        state.removeArmed = "";
        return true;
      }
      const rebuildable = state.installs.some((item) => item.id === id);
      setStatus("Click again to remove " + label + ". " + (rebuildable
        ? "Adding its installation again indexes it anew."
        : "It cannot be recovered without an exported copy."), "warn");
      state.removeArmed = id;
      return false;
    },
    // Deletes a version; a baseline choice naming it becomes "none" (removing
    // the key would fall back to the install's previous). True when the
    // applied comparison was that version and must be applied again.
    async remove(id) {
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
      return state.appliedCompareId === id;
    },
    // A snapshot built from an install here stays; startup would re-index over
    // an imported one. It is the install's when it is of the same archive and
    // layout, whatever build id either was filed under: the web player, which
    // cannot read an install's build, files the same archive without one.
    async importSnapshot(data) {
      const mine = state.installs.find((item) => {
        const known = identityOf(item.id);
        return known && known.layout === data.archive.layout && sameArchive(known, data.archive);
      });
      const local = mine && state.versions.find((item) => item.id === mine.id);
      const info = local || (await db.save(data));
      state.versions = await db.versions();
      choose(info.id);
      setStatus((local ? "Already indexed " : "Imported ") + info.label, "info");
      return info;
    },
    // Saves the baseline choice and says what the primary button does next:
    // "none", "reopen" (another version or no library yet), "apply" or "close".
    commit(hasLibrary) {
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
      return { info, older };
    },
    rememberActive(selection = state.active) {
      prefs.setJSON(activeKey, selection);
    },
  };
}
